// The reads of Artifacts (04-contract §18; 12-artifacts/03-evaluation): catalog, list, get,
// evaluate and health, as a user session and as a connection, on a local tenant whose
// application-layer storage holds Artifacts put there directly. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activity,
  confirmDeletion,
  createOpsContext,
  issueConnection,
  type LinkedProvider,
  type LinkedReadAnswer,
  linkedProviders,
  previewDeletion,
  removeSlot,
  type StorageBackend,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../../test-backend/src/index.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "../app-storage.ts";
import type { ServedTenant } from "../callers.ts";
import { ContractError } from "../contract-error.ts";
import { CursorKeys } from "../cursor.ts";
import { type HomeLock, initLocalHome } from "../local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "../local-tenant.ts";
import { runOperation } from "../operations.ts";
import { BASELINE_PURPOSE, keyedHash, resultsValue } from "./hashes.ts";
import { CheckIntervals } from "./interval.ts";
import {
  type ArtifactCall,
  artifactCatalog,
  artifactEvaluate,
  artifactGet,
  artifactHealth,
  artifactList,
} from "./reads.ts";
import { writeHealth } from "./storage.ts";

/** A result read loosely, as a caller of the contract does. */
type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
// 2026-12-13 01:30 in Shanghai: the slot's "today" is the 13th.
const NOW = "2026-12-12T17:30:00.000Z";
const S = APP_SCHEMA;
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-reads-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

/** The steps a watch gives, read at each evaluation; changed by a test between two. */
let steps: Record<string, string>[] = [{ day: "2026-12-12", steps: "8000" }];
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
  read: async (): Promise<LinkedReadAnswer> =>
    away ?? { outcome: "rows", rows: steps, filtered: [] },
};
/** What the watch answers in place of rows; set by a test. */
let away: LinkedReadAnswer | undefined;
const providers = linkedProviders({ channels: watch });

let t: LocalTenant;
let keys: CursorKeys;
let money: string;
let spare: string;
let laptop: `ci_${string}`;

const A = `ar_${"A".repeat(16)}`;
const B = `ar_${"B".repeat(16)}`;
const R = `ar_${"R".repeat(16)}`;

/** A Spec over `spend`: a scalar total for the period, the daily series, an insight. */
const SPEND = {
  spec_version: 1,
  title: "Spending",
  params: {
    period: { kind: "date_range", label: "Period", default: "this_month", presets: ["today"] },
  },
  queries: {
    total: {
      sql: "SELECT sum(amount) AS total FROM spend WHERE day BETWEEN $1 AND $2",
      args: [
        { param: "period", part: "from" },
        { param: "period", part: "to" },
      ],
    },
    daily: { sql: "SELECT day, sum(amount) AS total FROM spend GROUP BY day ORDER BY day" },
  },
  blocks: [
    { id: "kpis", type: "stats", query: "total", items: [{ label: "Spent", column: "total" }] },
    { id: "trend", type: "chart", query: "daily", kind: "bar", x: "day", y: ["total"] },
    { id: "say", type: "insight", body: "Spent {{total.total}} this month.", based_on: ["total"] },
  ],
};

async function put(
  id: string,
  slot: string,
  spec: unknown,
  o: { rev?: number; baselines?: unknown; health?: string } = {},
) {
  const rev = o.rev ?? 1;
  await t.store.write((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
      await a.query(`INSERT INTO ${S}.artifacts VALUES ($1, $2, $3, $4, $5, $4, $5, $6)`, [
        id,
        slot,
        rev,
        t.user,
        NOW,
        o.health ?? "ok",
      ]);
      for (let r = 1; r <= rev; r++)
        await a.query(
          `INSERT INTO ${S}.artifact_revisions VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
          [
            id,
            r,
            JSON.stringify(spec),
            r === rev && o.baselines !== undefined ? JSON.stringify(o.baselines) : null,
            t.user,
            `2026-12-0${r}T00:00:00.000Z`,
            r === 1 ? null : `revision ${r}`,
          ],
        );
    }),
  );
}

const served = (intervals = new CheckIntervals()): ServedTenant => ({
  tenant: t.tenant,
  store: t.store,
  anchor: t.anchor,
  connections: {} as never,
  artifacts: { mode: "local", role: DEFAULT_APP_ROLE, intervals },
});

/** A call as the user session, or as `laptop` seeing `slots` (all when absent). */
const call = (
  params: Record<string, unknown>,
  o: {
    as?: "user" | "connection";
    slots?: string[];
    tenant?: ServedTenant;
    clock?: () => number;
    /** The call's instant; NOW by default. */
    now?: string;
    /** The web viewer's session: the user principal, its reads left unrecorded. */
    web?: true;
  } = {},
): ArtifactCall => {
  const connection = o.as === "connection";
  const now = o.now ?? NOW;
  return {
    tenant: o.tenant ?? served(),
    ctx: connection
      ? createOpsContext({
          tenant: t.tenant,
          actor: laptop,
          trigger: null,
          task: null,
          visibility:
            o.slots === undefined
              ? { kind: "all" }
              : { kind: "scoped", slots: o.slots.map((slot) => ({ slot })) },
          idempotency_window: 600_000,
          idempotency_key_window: 86_400_000,
          now,
          confirmation: null,
        } as never)
      : o.web === true
        ? // As runOperation gives it the web viewer's session: its reads unrecorded.
          { ...localUserContext(t, { now }), reads_unrecorded: true as const }
        : localUserContext(t, { now }),
    principal: connection ? "connection" : "user",
    cursors: keys,
    params,
    ...(o.clock !== undefined ? { clock: o.clock } : {}),
    ...(o.web === true ? { web: true as const } : {}),
  };
};

/** How many reads with `id` as their origin have been kept, buffered or written. */
const keptFor = (id: string) =>
  t.store.read(async (tx) => {
    const { readBufferOf } = await import("@fluxvita/saveslot-kernel");
    const buffered = readBufferOf(t.store)
      .entries()
      .map((e) => e.origin);
    const written = (
      await tx.query<{ origin: unknown }>("SELECT origin FROM read_log WHERE origin IS NOT NULL")
    ).rows.map((r) => r.origin);
    return [...written, ...buffered].filter(
      (o) => typeof o === "object" && o !== null && (o as { artifact?: unknown }).artifact === id,
    ).length;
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

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  const ctx = () => localUserContext(t, { now: NOW });
  money = (
    (await schemaDraft(t.store, ctx(), {
      document: {
        slot: "money",
        base_version: null,
        timezone: "Asia/Shanghai",
        tables: [
          {
            name: "spend",
            kind: "base",
            description: "one row per purchase",
            time: { type: "none" },
            fields: [
              { name: "item", type: "text", required: true, description: "what" },
              { name: "amount", type: "decimal", scale: 2, description: "how much" },
              { name: "day", type: "date", description: "when" },
            ],
          },
        ],
      },
    } as never)) as unknown as { slot_id: string }
  ).slot_id;
  spare = (
    (await schemaDraft(t.store, ctx(), {
      document: {
        slot: "spare",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "notes",
            kind: "base",
            description: "nothing yet",
            time: { type: "none" },
            fields: [{ name: "note", type: "text", description: "what" }],
          },
        ],
      },
    } as never)) as unknown as { slot_id: string }
  ).slot_id;
  await write(t.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "groceries and a lunch" }],
    ops: [
      {
        table: "spend",
        intent: "insert",
        set: { item: "groceries", amount: "40.00", day: "2026-12-02" },
      },
      {
        table: "spend",
        intent: "insert",
        set: { item: "lunch", amount: "12.50", day: "2026-12-10" },
      },
      {
        table: "spend",
        intent: "insert",
        set: { item: "book", amount: "30.00", day: "2026-11-20" },
      },
    ],
  } as never);
  // A second slot in use, with a table of the same name: an evaluation reads its own slot only.
  await schemaDraft(t.store, ctx(), {
    document: {
      slot: "other",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "spend",
          kind: "base",
          description: "someone else's",
          time: { type: "none" },
          fields: [
            { name: "item", type: "text", required: true, description: "what" },
            { name: "amount", type: "decimal", scale: 2, description: "how much" },
            { name: "day", type: "date", description: "when" },
          ],
        },
      ],
    },
  } as never);
  await write(t.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "a car" }],
    ops: [
      {
        table: "other.spend",
        intent: "insert",
        set: { item: "car", amount: "9000.00", day: "2026-12-05" },
      },
    ],
  } as never);
  // A slot with a linked table: its rows change with no write.
  await schemaDraft(
    t.store,
    ctx(),
    {
      document: {
        slot: "watch",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "steps",
            kind: "linked",
            description: "steps, from the watch",
            link: { provider: "channels", target: "watch/steps" },
          },
        ],
      },
    } as never,
    { linked: providers },
  );
  laptop = (await issueConnection(t.store, ctx(), { name: "laptop", via: "token" })).id;
  await put(A, money, SPEND, { rev: 3 });
  await put(B, money, { ...SPEND, title: "Spending again" });
  await put(R, spare, { ...SPEND, title: "Of a removed slot" });
  await removeSlot(t.store, ctx(), { slot_id: spare } as never);
}, T);

afterAll(async () => {
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);

describe("artifact.catalog", () => {
  it("every block type; one with its schema; an unknown one refused", () => {
    const all = artifactCatalog({}) as { blocks: { type: string; schema?: object }[] };
    expect(all.blocks.length).toBe(16);
    const one = artifactCatalog({ block_type: "chart" }) as { blocks: { schema?: object }[] };
    expect(one.blocks).toHaveLength(1);
    expect(one.blocks[0]?.schema).toBeDefined();
    expect(() => artifactCatalog({ block_type: "gauge" })).toThrow(
      expect.objectContaining({
        code: "invalid_argument",
        detail: expect.objectContaining({
          reason: "unknown_block_type",
          param: "block_type",
          // The kinds there are, for the caller to pick one.
          allowed_values: all.blocks.map((b) => b.type),
        }),
      }),
    );
  });
});

describe("artifact.list", () => {
  it(
    "a user session sees all, the removed slot's included; a connection sees only what its range holds",
    async () => {
      const ids = async (c: ArtifactCall) =>
        ((await artifactList(c)) as { artifacts: { id: string }[] }).artifacts.map((a) => a.id);
      expect(await ids(call({}))).toEqual([A, B, R]);
      expect(await ids(call({}, { as: "connection" }))).toEqual([A, B]);
      expect(await ids(call({}, { as: "connection", slots: [spare] }))).toEqual([]);
      expect(await ids(call({ slot: "money" }))).toEqual([A, B]);
      // By its name without ASCII case, as every operation takes a slot.
      expect(await ids(call({ slot: "Money" }))).toEqual([A, B]);
      expect(await refusal(artifactList(call({ slot: "" })))).toMatchObject({
        code: "invalid_argument",
        reason: "malformed",
        param: "slot",
      });
      expect(
        await refusal(artifactList(call({ slot: "money" }, { as: "connection", slots: [] }))),
      ).toMatchObject({
        code: "not_found",
        reason: "slot",
      });
    },
    T,
  );

  it(
    "each with its slot's name as it is now; one whose slot is removed has only its ID",
    async () => {
      const listed = (await artifactList(call({}))) as {
        artifacts: { id: string; slot: string; slot_name?: string }[];
      };
      const byId = new Map(listed.artifacts.map((a) => [a.id, a]));
      expect(byId.get(A)?.slot_name).toBe("money");
      expect(byId.get(B)?.slot_name).toBe("money");
      expect(byId.get(R)?.slot).toBe(spare);
      expect(byId.get(R)).not.toHaveProperty("slot_name");
      const got = (await artifactGet(call({ artifact: A }))) as {
        artifact: { slot_name?: string };
      };
      expect(got.artifact.slot_name).toBe("money");
      const gone = (await artifactGet(call({ artifact: R }))) as { artifact: object };
      expect(gone.artifact).not.toHaveProperty("slot_name");
    },
    T,
  );

  it(
    "pages by ID: limit, then the position after the last",
    async () => {
      const first = (await artifactList(call({ limit: 2 }))) as {
        artifacts: { id: string }[];
        next_position?: string;
      };
      expect(first.artifacts.map((a) => a.id)).toEqual([A, B]);
      expect(first.next_position).toBe(`ar:${B}`);
      // PageResult's total (04-contract-types): every one listed, whatever the page.
      expect((first as unknown as { total: number }).total).toBe(3);
      const second = (await artifactList(call({ limit: 2, position: first.next_position }))) as {
        artifacts: { id: string }[];
        next_position?: string;
      };
      expect(second.artifacts.map((a) => a.id)).toEqual([R]);
      expect(second.next_position).toBeUndefined();
      expect((second as unknown as { total: number }).total).toBe(3);
      // A connection's: only what its range holds.
      expect(
        ((await artifactList(call({}, { as: "connection" }))) as { total: number }).total,
      ).toBe(2);
    },
    T,
  );
});

describe("artifact.get", () => {
  it(
    "the summary, the Spec as stored, the revisions newest first and paged",
    async () => {
      const r = (await artifactGet(call({ artifact: A, limit: 2 }))) as Record<string, Loose>;
      expect(r["artifact"]).toMatchObject({
        id: A,
        slot: money,
        title: "Spending",
        rev: 3,
        rev_token: "3.0",
        health: "ok",
        updated_by: { kind: "user", id: t.user },
      });
      expect(r["artifact"]["link"]).toBeUndefined();
      expect(Object.keys(r["spec"])).toEqual([
        "spec_version",
        "title",
        "params",
        "queries",
        "blocks",
      ]);
      expect(r["revisions"].map((x: { rev: number }) => x.rev)).toEqual([3, 2]);
      expect(r["revisions"][0]).toMatchObject({ rev_token: "3.0", note: "revision 3" });
      expect(r["next_position"]).toBe("rev:2");
      // PageResult's total (04-contract-types): every revision, whatever the page.
      expect(r["total"]).toBe(3);
      const rest = (await artifactGet(call({ artifact: A, position: "rev:2" }))) as Record<
        string,
        Loose
      >;
      expect(rest["revisions"].map((x: { rev: number }) => x.rev)).toEqual([1]);
      expect(rest["revisions"][0]["note"]).toBeUndefined();
      expect(rest["total"]).toBe(3);
    },
    T,
  );

  it(
    "an older revision by number; a number past the current: not_found (revision)",
    async () => {
      const r = (await artifactGet(call({ artifact: A, rev: 1 }))) as Record<string, Loose>;
      expect(r["spec"]["title"]).toBe("Spending");
      expect(await refusal(artifactGet(call({ artifact: A, rev: 4 })))).toMatchObject({
        code: "not_found",
        reason: "revision",
      });
    },
    T,
  );

  it(
    "not there, or out of a connection's range, or its slot removed for a connection: the same not_found",
    async () => {
      const nf = { code: "not_found", reason: "artifact" };
      expect(await refusal(artifactGet(call({ artifact: `ar_${"Z".repeat(16)}` })))).toEqual(nf);
      expect(await refusal(artifactGet(call({ artifact: "not-an-id" })))).toEqual(nf);
      expect(
        await refusal(artifactGet(call({ artifact: A }, { as: "connection", slots: [spare] }))),
      ).toEqual(nf);
      expect(await refusal(artifactGet(call({ artifact: R }, { as: "connection" })))).toEqual(nf);
      // The user session still reads it.
      expect(
        ((await artifactGet(call({ artifact: R }))) as Record<string, Loose>)["artifact"]["id"],
      ).toBe(R);
    },
    T,
  );

  it(
    "a principal of a kind this version does not know: held to its range as a connection is",
    async () => {
      const get = (actor: string, artifact: string) =>
        runOperation({
          tenant: served(),
          cursors: keys,
          operation: "artifact.get",
          call: {
            ctx: {
              ...localUserContext(t, { now: NOW }),
              actor: actor as never,
              visibility: { kind: "scoped", slots: [{ slot: spare as never }] },
            },
            params: { artifact },
            scopes: ["saveslot.read"],
          },
          warn: () => {},
        });
      const unknown = `mb_${"7".repeat(26)}`;
      const nf = { code: "not_found", reason: "artifact" };
      // Out of its range, and one whose slot was removed: only the user reads them.
      for (const id of [A, R]) {
        for (const actor of [unknown, laptop]) expect(await refusal(get(actor, id))).toEqual(nf);
        expect(await get(t.user, id)).toMatchObject({ artifact: { id } });
      }
    },
    T,
  );

  it(
    "params without evaluate: refused before anything is read (04-contract §18 «Parameters»)",
    async () => {
      const refused = { code: "invalid_argument", reason: "malformed", param: "params" };
      const params = { period: { preset: "today" } };
      for (const p of [
        { artifact: A, params },
        { artifact: A, params: [] },
        { artifact: A, params: "{}" },
        { artifact: A, params, evaluate: false },
        { artifact: A, params, check: true },
        // An Artifact there is none of: refused at params all the same, not not_found.
        { artifact: `ar_${"Z".repeat(16)}`, params },
      ])
        expect(await refusal(artifactGet(call(p))), JSON.stringify(p)).toEqual(refused);
      // With evaluate, they are the evaluation's.
      const r = (await artifactGet(call({ artifact: A, evaluate: true, params }))) as Record<
        string,
        Loose
      >;
      expect(r["evaluation"]["params"]["period"]).toMatchObject({ preset: "today" });
      // An empty object gives no parameters: taken as none, with or without evaluate.
      for (const p of [
        { artifact: A, params: {} },
        { artifact: A, params: {}, evaluate: false },
        { artifact: A, params: {}, check: true },
      ]) {
        const got = (await artifactGet(call(p))) as Record<string, Loose>;
        expect(got["artifact"]["id"], JSON.stringify(p)).toBe(A);
        expect(got["evaluation"]).toBeUndefined();
      }
    },
    T,
  );
});

type Evaluation = {
  rev: number;
  timezone?: string;
  params: Record<string, unknown>;
  etag: string;
  queries: Record<string, Loose>;
  tables?: string[];
  blocks_meta?: Record<string, Loose>;
};

describe("artifact.evaluate", () => {
  it(
    "each query once, as the caller, on the slot; the period in the slot's time zone",
    async () => {
      const e = (await artifactEvaluate(call({ artifact: A }))) as Evaluation;
      expect(e.rev).toBe(3);
      expect(e.timezone).toBe("Asia/Shanghai");
      expect(e.params).toEqual({
        period: { kind: "date_range", preset: "this_month", from: "2026-12-01", to: "2026-12-31" },
      });
      expect(e.queries["total"]).toMatchObject({ status: "ok", rows: [["52.5"]] });
      expect(e.queries["daily"]).toMatchObject({
        status: "ok",
        columns: [
          { name: "day", type: "date" },
          { name: "total", type: "decimal" },
        ],
      });
      expect(e.queries["daily"].rows).toHaveLength(3);
      const today = (await artifactEvaluate(
        call({ artifact: A, params: { period: { preset: "today" } } }),
      )) as Evaluation;
      expect(today.queries["total"].rows).toEqual([[null]]);
    },
    T,
  );

  it(
    "tables: the tables its queries read, by the IDs an activity entry names, each once; a failed query adds none",
    async () => {
      // The ID of money's spend, as an activity entry of a write to it names it.
      const feed = (await activity(t.store, localUserContext(t, { now: NOW }), {
        limit: 200,
      })) as unknown as {
        entries: { slot_id: string | null; tables: { table_id: string; name?: string }[] }[];
      };
      const spend = feed.entries
        .filter((e) => e.slot_id === money)
        .flatMap((e) => e.tables)
        .find((x) => x.name === "spend")?.table_id;
      expect(typeof spend).toBe("string");
      // Both queries read spend: it once. A connection is given them too.
      for (const as of ["user", "connection"] as const) {
        const e = (await artifactEvaluate(call({ artifact: A }, { as }))) as Evaluation;
        expect(e.tables).toEqual([spend]);
      }
      // A query refused at its analysis read nothing: the one that ran gives the table.
      const id = `ar_${"G".repeat(16)}`;
      await put(id, money, {
        ...SPEND,
        queries: { ...SPEND.queries, daily: { sql: "SELECT day FROM nowhere" } },
      });
      const half = (await artifactEvaluate(call({ artifact: id }))) as Evaluation;
      expect(half.queries["daily"].status).toBe("failed");
      expect(half.tables).toEqual([spend]);
    },
    T,
  );

  it(
    "a connection that sees the slot but not its table: its queries refused, and no tables given",
    async () => {
      // money in its range, none of money's tables: the Artifact is listed by its slot, and each
      // query, evaluated within the caller's range, does not find spend.
      const base = call({ artifact: A }, { as: "connection" });
      const partial: ArtifactCall = {
        ...base,
        ctx: {
          ...base.ctx,
          visibility: { kind: "scoped", slots: [{ slot: money as never, tables: [] }] },
        },
      };
      const e = (await artifactEvaluate(partial)) as Evaluation;
      for (const q of ["total", "daily"]) expect(e.queries[q].status).toBe("failed");
      expect(e.tables).toBeUndefined();
    },
    T,
  );

  it(
    "the web viewer's session leaves no read record, its evaluation and its health check; the user session's does",
    async () => {
      const before = await keptFor(B);
      await artifactEvaluate(call({ artifact: B }, { web: true }));
      await artifactHealth(call({ artifact: B }, { web: true }));
      expect(await keptFor(B)).toBe(before);
      await artifactEvaluate(call({ artifact: B }));
      // Its two queries, each one read.
      expect(await keptFor(B)).toBe(before + 2);
    },
    T,
  );

  it(
    "a parameter not offered: invalid_argument at it",
    async () => {
      expect(
        await refusal(
          artifactEvaluate(call({ artifact: A, params: { period: { preset: "this_year" } } })),
        ),
      ).toMatchObject({ code: "invalid_argument", param: "params/period" });
    },
    T,
  );

  it(
    "a query that fails fails alone; health written broken at the defaults, ok again when fixed",
    async () => {
      const id = `ar_${"F".repeat(16)}`;
      const bad = {
        ...SPEND,
        queries: {
          ...SPEND.queries,
          daily: { sql: "SELECT day, sum(amount) AS total FROM nowhere GROUP BY day" },
        },
      };
      await put(id, money, bad);
      const e = (await artifactEvaluate(call({ artifact: id }))) as Evaluation;
      expect(e.queries["total"].status).toBe("ok");
      expect(e.queries["daily"]).toMatchObject({
        status: "failed",
        error: { code: "sql_rejected" },
      });
      const h = (await artifactHealth(call({ artifact: id }))) as Record<string, Loose>;
      expect(h["health"]).toBe("broken");
      expect(h["problems"]).toEqual([
        expect.objectContaining({
          path: "/queries/daily",
          code: "sql_rejected",
          blocks: ["trend"],
        }),
      ]);
      const listed = (await artifactGet(call({ artifact: id }))) as Record<string, Loose>;
      expect(listed["artifact"]["health"]).toBe("broken");
    },
    T,
  );

  it(
    "a check after a skipped query recovers without a write and can then reuse a complete result",
    async () => {
      // The deadline set at 0; the first query begins at 0, the second after the budget.
      const times = [0, 0, 6_000];
      const clock = () => times.shift() ?? 6_000;
      const e = (await artifactEvaluate(call({ artifact: B }, { clock }))) as Evaluation;
      expect(e.queries["total"].status).toBe("ok");
      expect(e.queries["daily"]).toEqual({ status: "skipped" });
      const recovered = (await artifactEvaluate(
        call({ artifact: B, if_none_match: e.etag }, { web: true }),
      )) as Evaluation;
      expect(recovered).toMatchObject({
        queries: { total: { status: "ok" }, daily: { status: "ok" } },
      });
      expect(recovered.etag).not.toBe(e.etag);
      expect(
        await artifactEvaluate(call({ artifact: B, if_none_match: recovered.etag }, { web: true })),
      ).toEqual({ not_modified: true, etag: recovered.etag });
    },
    T,
  );

  it(
    "the removed slot's Artifact for the user session: every query source_removed",
    async () => {
      const e = (await artifactEvaluate(call({ artifact: R }))) as Evaluation;
      expect(Object.values(e.queries)).toEqual([
        { status: "source_removed" },
        { status: "source_removed" },
      ]);
      expect(e).not.toHaveProperty("timezone");
      const h = (await artifactHealth(call({ artifact: R }))) as Record<string, Loose>;
      expect(h).toEqual({ health: "source_removed" });
    },
    T,
  );

  it(
    "if_none_match: the owner's not modified without running; a connection's when the result is the same",
    async () => {
      const first = (await artifactEvaluate(call({ artifact: A }))) as Evaluation;
      const again = await artifactEvaluate(
        call({ artifact: A, if_none_match: first.etag }, { tenant: served() }),
      );
      expect(again).toEqual({ not_modified: true, etag: first.etag });
      const viaConnection = (await artifactEvaluate(
        call({ artifact: A }, { as: "connection" }),
      )) as Evaluation;
      expect(viaConnection.etag).not.toBe(first.etag);
      expect(
        await artifactEvaluate(
          call(
            { artifact: A, if_none_match: viaConnection.etag },
            { as: "connection", tenant: served() },
          ),
        ),
      ).toEqual({ not_modified: true, etag: viaConnection.etag });
    },
    T,
  );

  it(
    "checks of the same caller, Artifact and parameters within 30 s: rate_limited (min_interval)",
    async () => {
      const tenant = served(new CheckIntervals());
      let ms = 0;
      const clock = () => ms;
      await artifactEvaluate(call({ artifact: B, if_none_match: "x" }, { tenant, clock }));
      ms = 10_000;
      expect(
        await refusal(
          artifactEvaluate(call({ artifact: B, if_none_match: "x" }, { tenant, clock })),
        ),
      ).toMatchObject({
        code: "rate_limited",
        reason: "min_interval",
        retry_after: 20,
      });
      // Other parameters, or no if_none_match: not counted against it.
      await artifactEvaluate(
        call(
          { artifact: B, if_none_match: "x", params: { period: { preset: "today" } } },
          { tenant, clock },
        ),
      );
      await artifactEvaluate(call({ artifact: B }, { tenant, clock }));
      ms = 31_000;
      await artifactEvaluate(call({ artifact: B, if_none_match: "x" }, { tenant, clock }));
    },
    T,
  );

  it(
    "an insight's written_at to all; stale only to the owner, only at the defaults, only when the result moved",
    async () => {
      const id = `ar_${"I".repeat(16)}`;
      const current = (await artifactEvaluate(call({ artifact: A }))) as Evaluation;
      const results = new Map([
        [
          "total",
          { columns: current.queries["total"].columns, rows: current.queries["total"].rows },
        ],
      ]);
      const same = keyedHash(keys.derive(BASELINE_PURPOSE), resultsValue(["total"], results));
      await put(id, money, SPEND, {
        baselines: { say: { written_at: "2026-12-01T00:00:00.000Z", hash: same, seq: 1 } },
      });
      const fresh = (await artifactEvaluate(call({ artifact: id }))) as Evaluation;
      expect(fresh.blocks_meta).toEqual({ say: { written_at: "2026-12-01T00:00:00.000Z" } });
      const moved = `ar_${"J".repeat(16)}`;
      await put(moved, money, SPEND, {
        baselines: {
          say: {
            written_at: "2026-12-01T00:00:00.000Z",
            hash: `${keys.derive(BASELINE_PURPOSE).current}.other`,
            seq: 1,
          },
        },
      });
      expect(
        ((await artifactEvaluate(call({ artifact: moved }))) as Evaluation).blocks_meta,
      ).toEqual({
        say: { written_at: "2026-12-01T00:00:00.000Z", stale: true },
      });
      expect(
        ((await artifactEvaluate(call({ artifact: moved }, { as: "connection" }))) as Evaluation)
          .blocks_meta,
      ).toEqual({ say: { written_at: "2026-12-01T00:00:00.000Z" } });
      expect(
        (
          (await artifactEvaluate(
            call({ artifact: moved, params: { period: { preset: "today" } } }),
          )) as Evaluation
        ).blocks_meta,
      ).toEqual({ say: { written_at: "2026-12-01T00:00:00.000Z" } });
    },
    T,
  );
});

describe("artifact.get with evaluate and check", () => {
  it(
    "the evaluation of the revision shown; the check of the current revision at the defaults",
    async () => {
      const r = (await artifactGet(call({ artifact: A, evaluate: true, check: true }))) as Record<
        string,
        Loose
      >;
      expect(r["evaluation"]).toMatchObject({ artifact: A, rev: 3 });
      expect(r["health"]).toBe("ok");
      expect(r["problems"]).toBeUndefined();
      const old = (await artifactGet(call({ artifact: A, rev: 1, evaluate: true }))) as Record<
        string,
        Loose
      >;
      expect(old["evaluation"]["rev"]).toBe(1);
    },
    T,
  );
});

describe("artifact.get: the summary's health when the call itself concludes one (04-contract §18)", () => {
  const BROKEN = {
    ...SPEND,
    queries: { ...SPEND.queries, daily: { sql: "SELECT day, amount AS total FROM nowhere" } },
  };
  let n = 0;
  /** An Artifact with `stored` as its stored health, whatever its queries give. */
  const kept = async (stored: "ok" | "broken", spec: unknown = SPEND, rev = 1) => {
    const id = `ar_${"S".repeat(13)}${String(++n).padStart(3, "0")}`;
    await put(id, money, spec, { health: stored, rev });
    return id;
  };
  const get = async (params: Record<string, unknown>, o: Loose = {}) =>
    (await artifactGet(call(params, o))) as Record<string, Loose>;
  const stored = async (id: string) => (await get({ artifact: id }))["artifact"].health;

  it.each([
    ["check", { check: true }],
    ["evaluate at the defaults", { evaluate: true }],
    ["evaluate and check", { evaluate: true, check: true }],
    [
      "evaluate with other parameters, and check",
      {
        evaluate: true,
        check: true,
        params: { period: { preset: "today" } },
      },
    ],
    ["check beside an older revision", { rev: 1, evaluate: true, check: true }],
  ])(
    "%s: the health concluded, not the one stored before",
    async (_what, asked) => {
      for (const [before, spec, after] of [
        ["broken", SPEND, "ok"],
        ["ok", BROKEN, "broken"],
      ] as const) {
        const id = await kept(before, spec, 2);
        const r = await get({ artifact: id, ...asked });
        expect(r["artifact"].health).toBe(after);
        if ("check" in asked) expect(r["health"]).toBe(after);
        expect(await stored(id)).toBe(after);
      }
    },
    T,
  );

  it.each([
    ["neither", {}],
    [
      "evaluate with other parameters",
      {
        evaluate: true,
        params: { period: { preset: "today" } },
      },
    ],
    ["evaluate of an older revision", { rev: 1, evaluate: true }],
  ])(
    "%s: nothing concluded, the stored health",
    async (_what, asked) => {
      const id = await kept("broken", SPEND, 2);
      expect((await get({ artifact: id, ...asked }))["artifact"].health).toBe("broken");
      expect(await stored(id)).toBe("broken");
    },
    T,
  );

  it(
    "the budget runs out: the stored health; with evaluate done and the check cut, the evaluation's",
    async () => {
      // A query skipped counts as a problem in the check's own answer, and concludes nothing.
      for (const asked of [{ check: true }, { evaluate: true }, { evaluate: true, check: true }]) {
        const cut = await kept("ok");
        // The deadline, the first query, and past the deadline; the second time for a check that
        // follows an evaluation, whose budget is its own.
        const times = [0, 0, 6_000, 6_000, 6_000];
        const r = await get({ artifact: cut, ...asked }, { clock: () => times.shift() ?? 12_000 });
        if ("evaluate" in asked)
          expect(
            Object.values(r["evaluation"].queries as Loose).some(
              (q) => (q as Loose).status !== "ok",
            ),
          ).toBe(true);
        if ("check" in asked) expect(r["health"]).toBe("broken");
        expect(r["artifact"].health).toBe("ok");
        expect(await stored(cut)).toBe("ok");
      }
      const both = await kept("broken");
      // The evaluation reads the clock three times (its deadline, two queries), then the check.
      const later = [0, 0, 0, 0, 0, 6_000];
      const b = await get(
        { artifact: both, evaluate: true, check: true },
        { clock: () => later.shift() ?? 6_000 },
      );
      expect(b["evaluation"].queries.daily.status).toBe("ok");
      expect(b["artifact"].health).toBe("ok");
      expect(b["health"]).toBe("broken");
      expect((b["problems"] as Loose[]).map((x) => x["code"])).toContain("trial_budget_exceeded");
      expect(await stored(both)).toBe("ok");
    },
    T,
  );

  it(
    "a provider not reached for the moment: listed, and nothing concluded; another problem still is",
    async () => {
      const slot = await t.store.read(
        async (tx) =>
          (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'watch'")).rows[0]
            ?.id as string,
      );
      const spec = (more: object = {}) => ({
        spec_version: 1,
        title: "Steps",
        queries: { steps: { sql: "SELECT day, steps FROM steps" }, ...more },
        blocks: [{ id: "l", type: "list", query: "steps", column: "steps" }],
      });
      const made: string[] = [];
      const asked = async (before: "ok" | "broken", s: object) => {
        const id = `ar_${"M".repeat(13)}${String(++n).padStart(3, "0")}`;
        await put(id, slot, s, { health: before });
        made.push(id);
        const o = { tenant: { ...served(), linked: providers } };
        const evaluated = (await get({ artifact: id, evaluate: true }, o))["artifact"].health;
        const afterwards = await stored(id);
        const r = await get({ artifact: id, check: true }, o);
        return { r, seen: [evaluated, afterwards, r["artifact"].health, await stored(id)] };
      };
      const moment = {
        path: "/queries/steps",
        code: "unavailable",
        reason: "linked_unreachable",
        retry_after: 30,
        blocks: ["l"],
      };
      try {
        away = { outcome: "unreachable", retry_after: 30 };
        for (const before of ["ok", "broken"] as const) {
          const { r, seen } = await asked(before, spec());
          expect(seen).toEqual([before, before, before, before]);
          expect([r["health"], r["problems"]]).toEqual([before, [moment]]);
        }
        // Left stored by a slot's deletion that was cancelled: the slot is live, and answered so.
        for (const how of [{ evaluate: true }, { check: true }, { evaluate: true, check: true }]) {
          const id = `ar_${"M".repeat(13)}${String(++n).padStart(3, "0")}`;
          await put(id, slot, spec(), { health: "source_removed" });
          made.push(id);
          const r = await get(
            { artifact: id, ...how },
            { tenant: { ...served(), linked: providers } },
          );
          expect([r["artifact"].health, r["artifact"].slot_name]).toEqual(["broken", "watch"]);
          expect(await stored(id)).toBe("broken");
          if ("check" in how) expect([r["health"], r["problems"]]).toEqual(["broken", [moment]]);
          if ("evaluate" in how)
            expect(r["evaluation"].queries.steps.error).toEqual({
              code: "unavailable",
              reason: "linked_unreachable",
            });
        }
        const both = await asked("ok", spec({ gone: { sql: "SELECT x FROM nowhere" } }));
        expect(both.seen).toEqual(["broken", "broken", "broken", "broken"]);
        expect(both.r["problems"]).toContainEqual(moment);
        // Not to be tried again: a problem as any other, with why.
        away = { outcome: "unsupported" };
        const { r, seen } = await asked("ok", spec());
        expect(seen).toEqual(["broken", "broken", "broken", "broken"]);
        const [p] = r["problems"] as Loose[];
        expect([p?.["reason"], p?.["retry_after"]]).toEqual(["linked_unsupported", undefined]);
      } finally {
        away = undefined;
        await t.store.write((tx) =>
          withAppStorage(tx, DEFAULT_APP_ROLE, async (x) => {
            for (const id of made) await x.query(`DELETE FROM ${S}.artifacts WHERE id = $1`, [id]);
          }),
        );
      }
    },
    T,
  );

  it(
    "concluded but not written (the write failed, or an update came first): still the conclusion on the revision shown",
    async () => {
      /** The store, `f` run in place of the call's first write. */
      const instead = (f: (go: () => unknown) => Promise<unknown>) => {
        const tenant = served();
        const store = new Proxy(t.store, {
          get(target, prop) {
            const v = Reflect.get(target, prop, target);
            if (prop === "write")
              return (g: never) => f(() => (v as (g: never) => unknown).call(target, g));
            return typeof v === "function" ? v.bind(target) : v;
          },
        });
        return { tenant: { ...tenant, store } };
      };
      const lost = await kept("broken");
      const r = await get(
        { artifact: lost, check: true },
        instead(async () => {
          throw Object.assign(new Error("injected"), { code: "57P01" });
        }),
      );
      expect([r["artifact"].health, r["health"]]).toEqual(["ok", "ok"]);
      expect(await stored(lost)).toBe("broken");
      const moved = await kept("broken");
      const m = await get(
        { artifact: moved, check: true },
        instead(async (go) => {
          await t.store.write((tx) =>
            withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
              await a.query(
                `INSERT INTO ${S}.artifact_revisions VALUES ($1, 2, $2, NULL, $3, $4, NULL)`,
                [moved, JSON.stringify({ ...SPEND, title: "Changed meanwhile" }), t.user, NOW],
              );
              await a.query(`UPDATE ${S}.artifacts SET rev = 2 WHERE id = $1`, [moved]);
            }),
          );
          return go();
        }),
      );
      expect(m["artifact"]).toMatchObject({ rev: 1, title: SPEND.title, health: "ok" });
      expect([(m["spec"] as Loose)["title"], m["health"]]).toEqual([SPEND.title, "ok"]);
      expect((await get({ artifact: moved }))["artifact"]).toMatchObject({
        rev: 2,
        title: "Changed meanwhile",
        health: "broken",
      });
    },
    T,
  );
});

describe("the owner's etag follows the log only when the result does", () => {
  // Later the same day in the slot's zone (Asia/Shanghai): 2026-12-13 10:00.
  const LATER = "2026-12-13T02:00:00.000Z";

  it(
    "a result from the log alone, checked later the same day: not modified",
    async () => {
      const first = (await artifactEvaluate(call({ artifact: B }))) as Evaluation;
      expect(
        await artifactEvaluate(call({ artifact: B, if_none_match: first.etag }, { now: LATER })),
      ).toEqual({ not_modified: true, etag: first.etag });
    },
    T,
  );

  it.each([
    ["now()", "SELECT now() AS t, count(*) AS n FROM spend"],
    ["CURRENT_TIMESTAMP", "SELECT CURRENT_TIMESTAMP AS t, count(*) AS n FROM spend"],
    ["a comment in the call", "SELECT saveslot_now/**/() AS t, count(*) AS n FROM spend"],
    ["the name quoted", 'SELECT "saveslot_now"() AS t, count(*) AS n FROM spend'],
  ])(
    "a query reading the instant as %s: evaluated again, the new result given",
    async (_n, sql) => {
      const id = `ar_${"N".repeat(12)}${String(sql.length).padStart(4, "0")}`;
      await put(id, money, {
        spec_version: 1,
        title: "Now",
        queries: { at: { sql } },
        blocks: [{ id: "n", type: "stats", query: "at", items: [{ label: "Rows", column: "n" }] }],
      });
      const first = (await artifactEvaluate(call({ artifact: id }))) as Evaluation;
      const later = (await artifactEvaluate(
        call({ artifact: id, if_none_match: first.etag }, { now: LATER }),
      )) as Evaluation;
      expect(later.queries).toBeDefined();
      expect(later.etag).not.toBe(first.etag);
    },
    T,
  );

  it(
    "a write after the first evaluation: the check evaluates again",
    async () => {
      const id = `ar_${"W".repeat(16)}`;
      await put(id, money, { ...SPEND, title: "Writes" });
      const first = (await artifactEvaluate(call({ artifact: id }))) as Evaluation;
      await write(t.store, localUserContext(t, { now: NOW }), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "a coffee" }],
        ops: [
          {
            table: "money.spend",
            intent: "insert",
            set: { item: "coffee", amount: "4.00", day: "2026-12-11" },
          },
        ],
      } as never);
      const again = (await artifactEvaluate(
        call({ artifact: id, if_none_match: first.etag }, { tenant: served() }),
      )) as Evaluation;
      expect(again.etag).not.toBe(first.etag);
      expect(again.queries["total"].rows).toEqual([["56.5"]]);
    },
    T,
  );
});

describe("health, written only for the revision it was computed from", () => {
  it(
    "a write for an older revision changes nothing; for the current one it does",
    async () => {
      const id = `ar_${"H".repeat(16)}`;
      await put(id, money, SPEND, { rev: 2 });
      const write1 = await t.store.write((tx) =>
        withAppStorage(tx, DEFAULT_APP_ROLE, (a) => writeHealth(a, id, 1, "broken")),
      );
      expect(write1).toBe(false);
      expect(
        ((await artifactGet(call({ artifact: id }))) as Record<string, Loose>)["artifact"][
          "health"
        ],
      ).toBe("ok");
      expect(
        await t.store.write((tx) =>
          withAppStorage(tx, DEFAULT_APP_ROLE, (a) => writeHealth(a, id, 2, "broken")),
        ),
      ).toBe(true);
      expect(
        ((await artifactGet(call({ artifact: id }))) as Record<string, Loose>)["artifact"][
          "health"
        ],
      ).toBe("broken");
    },
    T,
  );
});

describe("the check interval, by the parameters as resolved", () => {
  it(
    "the defaults given or left out, in any key order: the same caller, Artifact and parameters",
    async () => {
      const tenant = served(new CheckIntervals());
      const clock = () => 0;
      await artifactEvaluate(call({ artifact: B, if_none_match: "x" }, { tenant, clock }));
      expect(
        await refusal(
          artifactEvaluate(
            call(
              { artifact: B, if_none_match: "x", params: { period: { preset: "this_month" } } },
              { tenant, clock },
            ),
          ),
        ),
      ).toMatchObject({ code: "rate_limited", reason: "min_interval" });
    },
    T,
  );
});

describe("a page kept to what the caller keeps (fit, as MCP's result budget gives it)", () => {
  it(
    "the Artifacts and the revisions: as many as kept, the next page from the first not kept",
    async () => {
      const seen: unknown[] = [];
      const keepOne = (r: unknown) => {
        seen.push(r);
        return 1;
      };
      const whole = (await artifactList(call({}))) as Loose;
      const ids = whole.artifacts.map((a: { id: string }) => a.id) as string[];
      expect(ids.length).toBeGreaterThan(1);
      const list = (await artifactList({ ...call({}), fit: keepOne })) as Loose;
      expect(list.artifacts.map((a: { id: string }) => a.id)).toEqual(ids.slice(0, 1));
      expect(list.next_position).toBe(`ar:${ids[0]}`);
      expect(list.total).toBe(whole.total);
      const rest = (await artifactList(call({ position: list.next_position }))) as Loose;
      expect(rest.artifacts.map((a: { id: string }) => a.id)).toEqual(ids.slice(1));
      const revs = ((await artifactGet(call({ artifact: A }))) as Loose).revisions.length;
      expect(revs).toBeGreaterThan(1);
      const got = (await artifactGet({ ...call({ artifact: A }), fit: keepOne })) as Loose;
      expect(got.revisions).toHaveLength(1);
      expect(got.next_position).toBe(`rev:${got.revisions[0].rev}`);
      // Measured whole: the caller saw every entry before it chose.
      expect((seen[0] as Loose).artifacts).toHaveLength(ids.length);
      expect((seen[1] as Loose).revisions).toHaveLength(revs);
      // Kept all, or more than there are: the page as it is.
      const all = (await artifactGet({ ...call({ artifact: A }), fit: () => revs })) as Loose;
      expect(all.revisions).toHaveLength(revs);
      expect(all.next_position).toBeUndefined();
    },
    T,
  );
});

describe("page positions", () => {
  it(
    "one not of the operation's form is refused, not ignored",
    async () => {
      expect(await refusal(artifactList(call({ position: "rev:2" })))).toMatchObject({
        code: "invalid_argument",
        param: "cursor",
      });
      expect(await refusal(artifactGet(call({ artifact: A, position: `ar:${B}` })))).toMatchObject({
        code: "invalid_argument",
        param: "cursor",
      });
    },
    T,
  );
});

describe("a baseline whose key was rotated out", () => {
  it(
    "counts as absent: written_at, no stale",
    async () => {
      const id = `ar_${"K".repeat(16)}`;
      await put(id, money, SPEND, {
        baselines: { say: { written_at: "2026-12-01T00:00:00.000Z", hash: "gone.abc", seq: 1 } },
      });
      expect(((await artifactEvaluate(call({ artifact: id }))) as Evaluation).blocks_meta).toEqual({
        say: { written_at: "2026-12-01T00:00:00.000Z" },
      });
    },
    T,
  );
});

describe("the owner's etag, pinned", () => {
  it(
    "a write committed between the first query and the end of the evaluation: the next check evaluates again",
    async () => {
      const id = `ar_${"X".repeat(16)}`;
      await put(id, money, { ...SPEND, title: "Racing" });
      // A store that, once a restricted statement has run, commits a write before going on.
      let wrote = false;
      const racing = new Proxy(t.store, {
        get(target, k) {
          if (k === "read")
            return async <R>(fn: (tx: never) => Promise<R>) => {
              let ran = false;
              const r = await target.read((tx) =>
                fn(
                  new Proxy(tx, {
                    get(x, m) {
                      if (m === "query")
                        return (text: string, params?: unknown) => {
                          if (text.includes("OFFSET 0 LIMIT")) ran = true;
                          return (
                            x as never as { query: (a: string, b?: unknown) => unknown }
                          ).query(text, params);
                        };
                      const v = Reflect.get(x, m);
                      return typeof v === "function" ? v.bind(x) : v;
                    },
                  }) as never,
                ),
              );
              if (ran && !wrote) {
                wrote = true;
                await write(target, localUserContext(t, { now: NOW }), {
                  sv: 1,
                  evidence: [{ kind: "user_message", text: "a bike" }],
                  ops: [
                    {
                      table: "other.spend",
                      intent: "insert",
                      set: { item: "bike", amount: "300.00", day: "2026-12-11" },
                    },
                  ],
                } as never);
              }
              return r;
            };
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      }) as TenantStore;
      const first = (await artifactEvaluate(
        call({ artifact: id }, { tenant: { ...served(), store: racing } }),
      )) as Evaluation;
      expect(wrote).toBe(true);
      const again = (await artifactEvaluate(
        call({ artifact: id, if_none_match: first.etag }, { tenant: served() }),
      )) as Evaluation;
      expect(again.queries).toBeDefined();
      expect(again.etag).not.toBe(first.etag);
    },
    T,
  );

  it(
    "a query over a linked table: the check evaluates again, and gives the new rows",
    async () => {
      const id = `ar_${"L".repeat(16)}`;
      const slot = ((await artifactList(call({ slot: "watch" }))) as { artifacts: unknown[] })
        .artifacts;
      expect(slot).toEqual([]);
      const watchSlot = await t.store.read(
        async (tx) =>
          (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'watch'")).rows[0]
            ?.id as string,
      );
      await put(id, watchSlot, {
        spec_version: 1,
        title: "Steps",
        queries: { steps: { sql: "SELECT day, steps FROM steps" } },
        blocks: [{ id: "l", type: "list", query: "steps", column: "steps" }],
      });
      const linked = { ...served(), linked: providers };
      steps = [{ day: "2026-12-12", steps: "8000" }];
      const first = (await artifactEvaluate(
        call({ artifact: id }, { tenant: linked }),
      )) as Evaluation;
      expect(first.queries["steps"].rows).toEqual([["2026-12-12", "8000"]]);
      steps = [{ day: "2026-12-12", steps: "9500" }];
      const again = (await artifactEvaluate(
        call(
          { artifact: id, if_none_match: first.etag },
          { tenant: { ...served(new CheckIntervals()), linked: providers } },
        ),
      )) as Evaluation;
      expect(again.queries["steps"].rows).toEqual([["2026-12-12", "9500"]]);
    },
    T,
  );

  it.skipIf(TEST_BACKEND !== "postgres")(
    "a query cut by what was left of the budget: skipped, and health not written",
    async () => {
      const ctx = () => localUserContext(t, { now: NOW });
      const heavy = (
        (await schemaDraft(t.store, ctx(), {
          document: {
            slot: "heavy",
            base_version: null,
            timezone: "UTC",
            tables: [
              {
                name: "nums",
                kind: "base",
                description: "numbers",
                time: { type: "none" },
                fields: [{ name: "n", type: "integer", description: "a number" }],
              },
            ],
          },
        } as never)) as unknown as { slot_id: string }
      ).slot_id;
      for (let b = 0; b < 3; b++)
        await write(t.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: "numbers" }],
          ops: Array.from({ length: 50 }, (_, i) => ({
            table: "heavy.nums",
            intent: "insert",
            set: { n: String(b * 50 + i) },
          })),
        } as never);
      const id = `ar_${"S".repeat(16)}`;
      await put(id, heavy, {
        spec_version: 1,
        title: "Slow",
        queries: { slow: { sql: "SELECT count(*) AS c FROM nums a, nums b, nums c, nums d" } },
        blocks: [
          { id: "s", type: "stats", query: "slow", items: [{ label: "Pairs", column: "c" }] },
        ],
      });
      // The deadline set at 0 (local mode: 5 s); the query begins with 100 ms of it left.
      const times = [0, 4_900];
      const clock = () => times.shift() ?? 4_900;
      const e = (await artifactEvaluate(call({ artifact: id }, { clock }))) as Evaluation;
      expect(e.queries["slow"]).toEqual({ status: "skipped" });
      expect(
        ((await artifactGet(call({ artifact: id }))) as Record<string, Loose>)["artifact"][
          "health"
        ],
      ).toBe("ok");
    },
    T,
  );
});

it(
  "preserves the actual window and omissions on a linked read",
  async () => {
    const { sql } = await import("@fluxvita/saveslot-kernel");
    const provider: LinkedProvider = {
      ...watch,
      read: async () => ({
        outcome: "rows",
        rows: [{ day: "2026-12-12", steps: "8000" }],
        filtered: [
          { from: "2026-12-08T00:00:00Z", to: "2026-12-09T00:00:00Z", reason: "Missing sample" },
        ],
      }),
    };
    const linked = linkedProviders({ channels: provider });
    const id = "ar_9W9W9W9W9W9W9W9W";
    const slot = await t.store.read(
      async (tx) =>
        (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name='watch'")).rows[0]?.id,
    );
    if (!slot) throw new Error("missing watch fixture");
    const query = "SELECT day,steps FROM watch.steps WHERE day >= '2026-09-15' ORDER BY day";
    await put(id, slot, {
      spec_version: 1,
      title: "Steps",
      queries: { steps: { sql: query } },
      blocks: [{ id: "l", type: "list", query: "steps", column: "steps" }],
    });
    const raw = await sql(t.store, call({}).ctx, { sql: query }, { linked });
    expect(raw.linked?.[0]).toMatchObject({
      default_window_hours: 720,
      filtered: [{ from: "2026-12-08T00:00:00.000Z" }],
    });
    const page = (await artifactEvaluate(
      call({ artifact: id }, { tenant: { ...served(), linked } }),
    )) as Loose;
    expect(page.queries.steps.status).toBe("ok");
    expect(page.queries.steps.linked).toEqual(raw.linked);
  },
  T,
);

it(
  "a linked table whose event time is a moment: the same rows a minute later are not modified, unless the provider leaves something out",
  async () => {
    let filtered: Extract<LinkedReadAnswer, { outcome: "rows" }>["filtered"] = [];
    const pulse: LinkedProvider = {
      ...unsupportedProvider(),
      resolve: async () => ({
        outcome: "resolved",
        resolution: {
          fields: [
            { name: "at", type: "zoned_datetime", description: "the moment" },
            { name: "bpm", type: "integer", description: "beats a minute" },
          ],
          time: { type: "event", field: "at" },
          structure_version: "1",
        },
      }),
      read: async () => ({
        outcome: "rows",
        rows: [{ at: "2026-12-12T08:00:00Z", bpm: "61" }],
        filtered,
      }),
    };
    const linked = linkedProviders({ channels: pulse });
    const slot = (
      (await schemaDraft(
        t.store,
        localUserContext(t, { now: NOW }),
        {
          document: {
            slot: "pulse",
            base_version: null,
            timezone: "UTC",
            tables: [
              {
                name: "beats",
                kind: "linked",
                description: "heart rate, from the watch",
                link: { provider: "channels", target: "watch/beats" },
              },
            ],
          },
        } as never,
        { linked },
      )) as unknown as { slot_id: string }
    ).slot_id;
    const id = `ar_${"8".repeat(16)}`;
    await put(id, slot, {
      spec_version: 1,
      title: "Pulse",
      queries: { beats: { sql: "SELECT at, bpm FROM beats" } },
      blocks: [{ id: "l", type: "list", query: "beats", column: "bpm" }],
    });
    const later = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();
    for (const as of ["user", "connection"] as const) {
      const check = async (now: string, etag?: string) =>
        (await artifactEvaluate(
          call(
            { artifact: id, ...(etag !== undefined ? { if_none_match: etag } : {}) },
            { as, now, tenant: { ...served(), linked } },
          ),
        )) as Loose;
      filtered = [];
      const first = await check(NOW);
      expect(first.queries.beats.rows).toHaveLength(1);
      const again = await check(later(60_000));
      // The range did move: the two instants are told apart only by it.
      expect(again.queries.beats.linked[0].range).not.toEqual(first.queries.beats.linked[0].range);
      expect(again.etag).toBe(first.etag);
      expect(await check(later(60_000), first.etag)).toEqual({
        not_modified: true,
        etag: first.etag,
      });
      filtered = [
        { from: "2026-12-08T00:00:00Z", to: "2026-12-09T00:00:00Z", reason: "Missing sample" },
      ];
      const less = await check(later(60_000), first.etag);
      expect(less.queries.beats.linked[0].filtered).toHaveLength(1);
      expect(less.etag).not.toBe(first.etag);
    }
  },
  T,
);

describe("tables_changed_at: when the tables read last changed (12-artifacts/03-evaluation §5, §7)", () => {
  const field = { name: "note", type: "text", description: "what" };
  const base = (name: string) => ({
    name,
    kind: "base",
    description: name,
    time: { type: "none" },
    fields: [field, { name: "day", type: "date", description: "when" }],
  });
  let log: string;
  /** Minutes passed: each write is at a time of its own. */
  let minutes = 0;
  const next = () => new Date(Date.parse(NOW) + ++minutes * 60_000).toISOString();
  const add = async (table: string) => {
    const at = next();
    // Its own each time: the same row again would change nothing.
    const text = `written at ${at}`;
    await write(t.store, localUserContext(t, { now: at }), {
      sv: 1,
      evidence: [{ kind: "user_message", text }],
      ops: [{ table: `diary.${table}`, intent: "insert", set: { note: text, day: "2026-12-10" } }],
    } as never);
    return at;
  };
  const artifact = async (letter: string, sql: string, baselines?: unknown) => {
    const id = `ar_${letter.repeat(16)}`;
    await put(
      id,
      log,
      {
        spec_version: 1,
        title: "Diary",
        queries: { q: { sql } },
        blocks: [
          { id: "n", type: "stats", query: "q", items: [{ label: "N", column: "n" }] },
          { id: "say", type: "insight", body: "Notes.", based_on: ["q"] },
        ],
      },
      baselines === undefined ? {} : { baselines },
    );
    return id;
  };
  const run = async (
    params: Record<string, unknown>,
    o: Parameters<typeof call>[1] = {},
  ): Promise<Loose> => await artifactEvaluate(call(params, o));

  beforeAll(async () => {
    log = (
      (await schemaDraft(t.store, localUserContext(t, { now: NOW }), {
        document: {
          slot: "diary",
          base_version: null,
          timezone: "UTC",
          tables: [
            base("notes"),
            base("dreams"),
            {
              name: "past",
              kind: "derived",
              description: "notes up to today",
              rule: {
                sql: "SELECT note AS note, count(*) AS n FROM notes WHERE day <= saveslot_today() GROUP BY note",
                time_dependency: "now",
              },
              fields: [
                { name: "note", description: "what" },
                { name: "n", description: "how many" },
              ],
            },
          ],
        },
      } as never)) as unknown as { slot_id: string }
    ).slot_id;
  }, T);

  it(
    "the latest of the tables read, and of no other table, to the owner, the viewer and a connection",
    async () => {
      const one = await artifact("a", "SELECT count(*) AS n FROM notes");
      const both = await artifact(
        "b",
        "SELECT (SELECT count(*) FROM notes) + (SELECT count(*) FROM dreams) AS n",
      );
      const notes = await add("notes");
      const dreams = await add("dreams");
      for (const o of [{}, { web: true as const }, { as: "connection" as const }]) {
        expect((await run({ artifact: one }, o)).tables_changed_at).toBe(notes);
        expect((await run({ artifact: both }, o)).tables_changed_at).toBe(dreams);
      }
    },
    T,
  );

  it(
    "through a derived table computed when read: when the base table of its rule changed",
    async () => {
      const id = await artifact("c", "SELECT count(*) AS n FROM past");
      const at = await add("notes");
      expect((await run({ artifact: id })).tables_changed_at).toBe(at);
    },
    T,
  );

  it(
    "confirming a deletion is a change of its table",
    async () => {
      const id = await artifact("d", "SELECT count(*) AS n FROM dreams");
      const said = await add("dreams");
      expect((await run({ artifact: id })).tables_changed_at).toBe(said);
      const source = await t.store.read(
        async (tx) =>
          (
            await tx.query<{ source_id: string }>(
              "SELECT source_id FROM sources ORDER BY seq DESC LIMIT 1",
            )
          ).rows[0]?.source_id as string,
      );
      const { binding } = await previewDeletion(t.store, { sources: [source] });
      const at = next();
      await confirmDeletion(t.store, t.anchor, localUserContext(t, { now: at }), {
        binding,
        handle: "dc_dream",
      });
      expect((await run({ artifact: id })).tables_changed_at).toBe(at);
    },
    T,
  );

  it(
    "a linked table has none: not given when only linked tables are read",
    async () => {
      const id = `ar_${"e".repeat(16)}`;
      const slot = await t.store.read(
        async (tx) =>
          (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'watch'")).rows[0]
            ?.id as string,
      );
      await put(id, slot, {
        spec_version: 1,
        title: "Steps",
        queries: { q: { sql: "SELECT day, steps FROM steps" } },
        blocks: [{ id: "l", type: "list", query: "q", column: "steps" }],
      });
      const e = await run({ artifact: id }, { tenant: { ...served(), linked: providers } });
      expect(e.queries.q.status).toBe("ok");
      expect(e.tables).toHaveLength(1);
      expect(e).not.toHaveProperty("tables_changed_at");
    },
    T,
  );

  it.each(["user", "connection"] as const)(
    "a table changed and the results did not, to a %s: evaluated again, the insight not outdated",
    async (as) => {
      // `now()` in it: the owner's etag is the result's too.
      const sql = "SELECT count(*) AS n FROM notes WHERE note = 'never' AND now() IS NOT NULL";
      const letter = as === "user" ? "f" : "g";
      const results = new Map([
        ["q", (await run({ artifact: await artifact(`${letter}`, sql) })).queries.q],
      ]);
      const id = await artifact(as === "user" ? "h" : "j", sql, {
        say: {
          written_at: NOW,
          hash: keyedHash(keys.derive(BASELINE_PURPOSE), resultsValue(["q"], results)),
          seq: 1,
        },
      });
      const first = await run({ artifact: id }, { as });
      expect(await run({ artifact: id, if_none_match: first.etag }, { as })).toEqual({
        not_modified: true,
        etag: first.etag,
      });
      const at = await add("notes");
      const again = await run({ artifact: id, if_none_match: first.etag }, { as });
      expect(again.queries.q.rows).toEqual(first.queries.q.rows);
      expect(again.tables_changed_at).toBe(at);
      expect(again.blocks_meta).toEqual({ say: { written_at: NOW } });
    },
    T,
  );

  it.each(["user", "connection"] as const)(
    "a write between any two reads of an evaluation by a %s: the next check has its time",
    async (as) => {
      const id = await artifact(as === "user" ? "k" : "m", "SELECT count(*) AS n FROM notes");
      let reads = 0;
      let after = 0;
      let written: string | undefined;
      const store = new Proxy(t.store, {
        get(target, key) {
          const v = Reflect.get(target, key, target) as unknown;
          if (typeof v !== "function") return v;
          if (key !== "read") return v.bind(target);
          return async (...args: unknown[]) => {
            const out = await v.apply(target, args);
            if (++reads === after) written = await add("notes");
            return out;
          };
        },
      });
      for (after = 1; ; after++) {
        reads = 0;
        written = undefined;
        const first = await run({ artifact: id }, { as, tenant: { ...served(), store } });
        if (written === undefined) break;
        const check = await run({ artifact: id, if_none_match: first.etag }, { as });
        const shown = check.not_modified === true ? first : check;
        expect(shown.tables_changed_at, `written after read ${after}`).toBe(written);
      }
      expect(after).toBeGreaterThan(3);
    },
    T,
  );
});
