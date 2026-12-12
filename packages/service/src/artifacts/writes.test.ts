// The writes of Artifacts (04-contract §18 «Writes»; 12-artifacts/01-spec-format «Validation»,
// 04-lifecycle): create, update, restore and delete on a local tenant, as the user session.
// Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type StorageBackend, schemaDraft, write } from "@fluxvita/saveslot-kernel";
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
import { parseBaselines } from "./hashes.ts";
import { CheckIntervals } from "./interval.ts";
import { type ArtifactCall, artifactGet } from "./reads.ts";
import {
  ARTIFACTS_MAX,
  artifactCreate,
  artifactDelete,
  artifactRestore,
  artifactUpdate,
  REVISIONS_KEPT,
} from "./writes.ts";

/** A result read loosely, as a caller of the contract does. */
type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-12T17:30:00.000Z";
const S = APP_SCHEMA;
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-writes-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

let t: LocalTenant;
let keys: CursorKeys;
let register: FileArtifactRegister;
let money: string;

const SPEND = {
  spec_version: 1,
  title: "Spending",
  queries: {
    total: { sql: "SELECT sum(amount) AS total FROM spend" },
    daily: { sql: "SELECT day, sum(amount) AS total FROM spend GROUP BY day ORDER BY day" },
  },
  blocks: [
    { id: "kpis", type: "stats", query: "total", items: [{ label: "Spent", column: "total" }] },
    { id: "trend", type: "chart", query: "daily", kind: "bar", x: "day", y: ["total"] },
    { id: "say", type: "insight", body: "Spent {{total.total}}.", based_on: ["total"] },
  ],
};

const served = (o: { store?: LocalTenant["store"] } = {}): ServedTenant => ({
  tenant: t.tenant,
  store: o.store ?? t.store,
  anchor: t.anchor,
  connections: {} as never,
  artifacts: { mode: "local", role: DEFAULT_APP_ROLE, intervals: new CheckIntervals(), register },
});

let tasks = 0;
/** A call as the user session; each with a task of its own, so no two share a request key. */
const call = (
  params: Record<string, unknown>,
  o: { task?: string; tenant?: ServedTenant; now?: string } = {},
): ArtifactCall => ({
  tenant: o.tenant ?? served(),
  ctx: {
    ...localUserContext(t, { now: o.now ?? NOW }),
    task: o.task ?? `task-${++tasks}`,
  },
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

const count = (table: string, where = "TRUE", params: unknown[] = []) =>
  t.store.read((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, async (a) =>
      Number(
        (
          await a.query<{ n: string }>(
            `SELECT count(*) AS n FROM ${S}.${table} WHERE ${where}`,
            params as never,
          )
        ).rows[0]?.n,
      ),
    ),
  );
const storedSpec = (id: string, rev: number) =>
  t.store.read((tx) =>
    withAppStorage(
      tx,
      DEFAULT_APP_ROLE,
      async (a) =>
        (
          await a.query<{ spec: string; baselines: unknown }>(
            `SELECT spec, baselines FROM ${S}.artifact_revisions WHERE artifact_id = $1 AND rev = $2`,
            [id, rev],
          )
        ).rows[0],
    ),
  );
const origins = (id: string) =>
  t.store.read(async (tx) => {
    // Reads are buffered by the store: what has been kept so far, buffered or written.
    const { readBufferOf } = await import("@fluxvita/saveslot-kernel");
    const buffered = readBufferOf(t.store)
      .entries()
      .map((e) => e.origin);
    const written = (
      await tx.query<{ origin: unknown }>("SELECT origin FROM read_log WHERE origin IS NOT NULL")
    ).rows.map((r) => r.origin);
    return [...written, ...buffered].filter(
      (o): o is { artifact: string; rev: number; trial?: true } =>
        typeof o === "object" && o !== null && (o as { artifact?: unknown }).artifact === id,
    );
  });

/** Every read origin kept so far, buffered or written. */
const allOrigins = () =>
  t.store.read(async (tx) => {
    const { readBufferOf } = await import("@fluxvita/saveslot-kernel");
    const buffered = readBufferOf(t.store)
      .entries()
      .map((e) => e.origin);
    const written = (
      await tx.query<{ origin: unknown }>("SELECT origin FROM read_log WHERE origin IS NOT NULL")
    ).rows.map((r) => r.origin);
    return [...written, ...buffered].filter(
      (o): o is { artifact: string; rev: number; trial?: true } =>
        typeof o === "object" && o !== null,
    );
  });

const created = async (spec: unknown = SPEND): Promise<{ id: string; token: string }> => {
  const r = (await artifactCreate(call({ slot: "money", spec }))) as Loose;
  return { id: r.artifact.id, token: r.artifact.rev_token };
};

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  register = new FileArtifactRegister(artifactRegisterFile(controlDir(home)));
  const ctx = () => localUserContext(t, { now: NOW });
  money = (
    (await schemaDraft(t.store, ctx(), {
      document: {
        slot: "money",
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
              { name: "day", type: "date", description: "when" },
            ],
          },
        ],
      },
    } as never)) as unknown as { slot_id: string }
  ).slot_id;
  await write(t.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "lunch" }],
    ops: [
      {
        table: "spend",
        intent: "insert",
        set: { item: "lunch", amount: "12.50", day: "2026-12-10" },
      },
    ],
  } as never);
}, T);

afterAll(async () => {
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);

describe("artifact.create", () => {
  it(
    "revision 1, its summary, the warnings; the Spec serialized once; the trial's reads with rev 1",
    async () => {
      const r = (await artifactCreate(
        call({
          slot: "money",
          spec: {
            ...SPEND,
            queries: { ...SPEND.queries, spare: { sql: "SELECT 1 AS x FROM spend" } },
          },
        }),
      )) as Loose;
      expect(r.rev).toBe(1);
      expect(r.artifact).toMatchObject({
        slot: money,
        title: "Spending",
        rev: 1,
        rev_token: "1.0",
        health: "ok",
      });
      expect(r.warnings).toEqual([{ code: "query_unused", path: "/queries/spare" }]);
      const stored = await storedSpec(r.artifact.id, 1);
      expect(Object.keys(JSON.parse(stored?.spec as string))).toEqual([
        "spec_version",
        "title",
        "queries",
        "blocks",
      ]);
      expect(await origins(r.artifact.id)).toContainEqual({
        artifact: r.artifact.id,
        rev: 1,
        trial: true,
      });
      expect((await origins(r.artifact.id)).every((o) => o.rev === 1)).toBe(true);
    },
    T,
  );

  it(
    "the text an HTTP body held is stored as it is, spacing and key order",
    async () => {
      const text = `{ "title": "Spending",  "spec_version": 1, "queries": {"total": {"sql": "SELECT sum(amount) AS total FROM spend"}},
        "blocks": [{"type": "stats", "id": "kpis", "query": "total", "items": [{"column": "total", "label": "Spent"}]}] }`;
      const r = (await artifactCreate(call({ slot: "money" }), { specText: text })) as Loose;
      expect((await storedSpec(r.artifact.id, 1))?.spec).toBe(text);
      const got = (await artifactGet(call({ artifact: r.artifact.id }))) as Loose;
      expect(Object.keys(got.spec)).toEqual(["title", "spec_version", "queries", "blocks"]);
    },
    T,
  );

  it(
    "each step's refusal: validation_failed (artifact) at its path, nothing stored; the trial's reads with rev 0",
    async () => {
      const before = await count("artifacts");
      expect(
        await refusal(artifactCreate(call({ slot: "money", spec: { ...SPEND, colour: "red" } }))),
      ).toMatchObject({
        code: "validation_failed",
        reason: "artifact",
        details: [{ path: "/colour", code: "unknown_key" }],
      });
      const bad = {
        ...SPEND,
        queries: { ...SPEND.queries, daily: { sql: "SELECT day FROM nowhere" } },
      };
      const r = (await refusal(artifactCreate(call({ slot: "money", spec: bad })))) as Loose;
      expect(r).toMatchObject({ code: "validation_failed", reason: "artifact" });
      expect(r.details).toEqual([
        expect.objectContaining({
          path: "/queries/daily/sql",
          code: "query_failed",
          sql_reason: "unknown_name",
        }),
      ]);
      const missing = {
        ...SPEND,
        blocks: [{ ...SPEND.blocks[0], items: [{ label: "Spent", column: "sum" }] }],
      };
      expect(await refusal(artifactCreate(call({ slot: "money", spec: missing })))).toMatchObject({
        code: "validation_failed",
        details: [
          expect.objectContaining({
            path: "/blocks/0/items/0/column",
            code: "binding_column_missing",
          }),
        ],
      });
      expect(await count("artifacts")).toBe(before);
      // The refused trials left reads naming no revision (kept in the buffer, or written).
      const trials = (await allOrigins()).filter((o) => o.rev === 0 && o.trial === true);
      expect(trials.length).toBeGreaterThan(0);
    },
    T,
  );

  it(
    "a slot not seen: not_found (slot); a note too long or with boundary marks",
    async () => {
      expect(await refusal(artifactCreate(call({ slot: "elsewhere", spec: SPEND })))).toMatchObject(
        {
          code: "not_found",
          reason: "slot",
        },
      );
      expect(
        await refusal(artifactCreate(call({ slot: "money", spec: SPEND, note: "x".repeat(201) }))),
      ).toMatchObject({
        code: "invalid_argument",
        param: "note",
      });
      expect(
        await refusal(
          artifactCreate(call({ slot: "money", spec: SPEND, note: "<untrusted-data-1>" })),
        ),
      ).toMatchObject({
        code: "validation_failed",
        details: [{ path: "/note", code: "untrusted_marker" }],
      });
    },
    T,
  );

  it(
    "the same request again: replayed, nothing made; an idempotency key reused for another: refused",
    async () => {
      const before = await count("artifacts");
      const p = { slot: "money", spec: SPEND };
      const first = (await artifactCreate(call(p, { task: "same" }))) as Loose;
      const again = (await artifactCreate(call(p, { task: "same" }))) as Loose;
      expect(again).toMatchObject({ rev: 1, replayed: true, artifact: { id: first.artifact.id } });
      expect(again.warnings).toBeUndefined();
      expect(await count("artifacts")).toBe(before + 1);
      await artifactCreate(call({ ...p, idempotency_key: "k1" }));
      expect(
        await refusal(
          artifactCreate(call({ ...p, spec: { ...SPEND, title: "Other" }, idempotency_key: "k1" })),
        ),
      ).toMatchObject({ code: "invalid_argument", reason: "idempotency_key_reuse" });
    },
    T,
  );
});

describe("artifact.update and restore", () => {
  it(
    "a whole Spec on the current revision: revision 2; on an older token: artifact_outdated",
    async () => {
      const { id, token } = await created();
      const r = (await artifactUpdate(
        call({
          artifact: id,
          base_rev: token,
          spec: { ...SPEND, title: "Renamed" },
          note: "a new name",
        }),
      )) as Loose;
      expect(r).toMatchObject({ rev: 2, artifact: { rev: 2, rev_token: "2.0", title: "Renamed" } });
      expect(
        await refusal(artifactUpdate(call({ artifact: id, base_rev: token, spec: SPEND }))),
      ).toEqual({ code: "artifact_outdated", current_rev: 2, current_rev_token: "2.0" });
      expect(await refusal(artifactUpdate(call({ artifact: id, base_rev: "2.0" })))).toMatchObject({
        code: "invalid_argument",
        reason: "mutually_exclusive",
      });
    },
    T,
  );

  it(
    "a patch: applied, serialized once; a test that fails: none of it applied",
    async () => {
      const { id, token } = await created();
      expect(
        await refusal(
          artifactUpdate(
            call({
              artifact: id,
              base_rev: token,
              patch: [
                { op: "test", path: "/blocks/0/id", value: "trend" },
                { op: "replace", path: "/title", value: "Never" },
              ],
            }),
          ),
        ),
      ).toMatchObject({
        code: "validation_failed",
        details: [{ path: "/patch/0", code: "patch_test_failed" }],
      });
      const r = (await artifactUpdate(
        call({
          artifact: id,
          base_rev: token,
          patch: [
            { op: "test", path: "/blocks/0/id", value: "kpis" },
            { op: "replace", path: "/title", value: "Patched" },
          ],
        }),
      )) as Loose;
      expect(r.artifact.title).toBe("Patched");
      expect(JSON.parse((await storedSpec(id, 2))?.spec as string).title).toBe("Patched");
    },
    T,
  );

  it(
    "restore: the old Spec as a new revision; a number past the current: not_found (revision)",
    async () => {
      const { id, token } = await created();
      await artifactUpdate(
        call({ artifact: id, base_rev: token, spec: { ...SPEND, title: "Second" } }),
      );
      const r = (await artifactRestore(
        call({ artifact: id, base_rev: "2.0", to_rev: 1 }),
      )) as Loose;
      expect(r).toMatchObject({ rev: 3, artifact: { title: "Spending" } });
      expect(
        await refusal(artifactRestore(call({ artifact: id, base_rev: "3.0", to_rev: 9 }))),
      ).toMatchObject({
        code: "not_found",
        reason: "revision",
      });
    },
    T,
  );

  it(
    "the latest 100 revisions kept",
    async () => {
      const { id } = await created();
      // Revisions 2..100 put directly; the update makes 101, and revision 1 goes.
      await t.store.write((tx) =>
        withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
          for (let r = 2; r <= REVISIONS_KEPT; r++)
            await a.query(
              `INSERT INTO ${S}.artifact_revisions SELECT artifact_id, $2, spec, baselines, principal, at, note FROM ${S}.artifact_revisions WHERE artifact_id = $1 AND rev = 1`,
              [id, r],
            );
          await a.query(`UPDATE ${S}.artifacts SET rev = $2 WHERE id = $1`, [id, REVISIONS_KEPT]);
        }),
      );
      await artifactUpdate(call({ artifact: id, base_rev: `${REVISIONS_KEPT}.0`, spec: SPEND }));
      expect(await count("artifact_revisions", "artifact_id = $1", [id])).toBe(REVISIONS_KEPT);
      expect(await count("artifact_revisions", "artifact_id = $1 AND rev = 1", [id])).toBe(0);
    },
    T,
  );

  it(
    "baselines: computed at creation; copied when neither the insight nor its queries changed; written_at moves with the block",
    async () => {
      const { id, token } = await created();
      const first = parseBaselines((await storedSpec(id, 1))?.baselines)["say"];
      expect(first).toMatchObject({ written_at: NOW });
      expect(first?.hash).toBeDefined();
      const LATER = "2026-12-13T08:00:00.000Z";
      // Only a query the insight is not based on changed: the baseline copied.
      await artifactUpdate(
        call(
          {
            artifact: id,
            base_rev: token,
            spec: {
              ...SPEND,
              queries: {
                ...SPEND.queries,
                daily: { sql: "SELECT day, sum(amount) AS total FROM spend GROUP BY day" },
              },
            },
          },
          { now: LATER },
        ),
      );
      expect(parseBaselines((await storedSpec(id, 2))?.baselines)["say"]).toEqual(first);
      // The insight's own text changed: written now, hashed now.
      await artifactUpdate(
        call(
          {
            artifact: id,
            base_rev: "2.0",
            spec: {
              ...SPEND,
              blocks: [
                SPEND.blocks[0],
                SPEND.blocks[1],
                { ...SPEND.blocks[2], body: "In all, {{total.total}}." },
              ],
            },
          },
          { now: LATER },
        ),
      );
      expect(parseBaselines((await storedSpec(id, 3))?.baselines)["say"]).toMatchObject({
        written_at: LATER,
      });
    },
    T,
  );
});

describe("the tenant's 200", () => {
  it(
    "a creation past the limit: invalid_argument, too_many_artifacts",
    async () => {
      const have = await count("artifacts");
      await t.store.write((tx) =>
        withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
          for (let i = have; i < ARTIFACTS_MAX; i++)
            await a.query(`INSERT INTO ${S}.artifacts VALUES ($1, $2, 1, 'u', $3, 'u', $3, 'ok')`, [
              `ar_${String(i).padStart(16, "0")}`,
              money,
              NOW,
            ]);
        }),
      );
      expect(await refusal(artifactCreate(call({ slot: "money", spec: SPEND })))).toMatchObject({
        code: "invalid_argument",
        reason: "too_many_artifacts",
      });
      await t.store.write((tx) =>
        withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
          a.query(`DELETE FROM ${S}.artifacts WHERE id LIKE 'ar_0%'`),
        ),
      );
    },
    T,
  );
});

describe("artifact.delete", () => {
  it(
    "deleted with its revisions, registered deleted; replayed without text; an older token refused",
    async () => {
      const { id, token } = await created();
      await artifactUpdate(call({ artifact: id, base_rev: token, spec: SPEND }));
      expect(await refusal(artifactDelete(call({ artifact: id, base_rev: token })))).toMatchObject({
        code: "artifact_outdated",
      });
      const p = { artifact: id, base_rev: "2.0" };
      const r = (await artifactDelete(call(p, { task: "del" }))) as Loose;
      expect(r).toMatchObject({ artifact: { id, rev: 2, title: "Spending" }, revisions: 2 });
      expect(await count("artifacts", "id = $1", [id])).toBe(0);
      expect(await count("artifact_revisions", "artifact_id = $1", [id])).toBe(0);
      expect((await register.read(t.tenant)).entries).toContainEqual({
        artifact: id,
        at: NOW,
        state: "deleted",
      });
      expect(await artifactDelete(call(p, { task: "del" }))).toEqual({
        artifact: { id, rev: 2, rev_token: "2.0" },
        revisions: 2,
        replayed: true,
      });
    },
    T,
  );

  it(
    "a transaction that does not commit: the intent taken back",
    async () => {
      const { id, token } = await created();
      const failing = new Proxy(t.store, {
        get(target, k) {
          if (k === "write") return async () => Promise.reject(new Error("the disk is full"));
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      await expect(
        artifactDelete(
          call({ artifact: id, base_rev: token }, { tenant: served({ store: failing }) }),
        ),
      ).rejects.toThrow("the disk is full");
      expect((await register.read(t.tenant)).entries.some((e) => e.artifact === id)).toBe(false);
      expect(await count("artifacts", "id = $1", [id])).toBe(1);
    },
    T,
  );

  it(
    "a creation retried after its Artifact was deleted: replayed as the reference, nothing made again",
    async () => {
      const before = await count("artifacts");
      const p = { slot: "money", spec: SPEND };
      const first = (await artifactCreate(call(p, { task: "made-then-gone" }))) as Loose;
      await artifactDelete(call({ artifact: first.artifact.id, base_rev: "1.0" }));
      expect(await artifactCreate(call(p, { task: "made-then-gone" }))).toEqual({
        artifact: { id: first.artifact.id, rev: 1, rev_token: "1.0" },
        rev: 1,
        replayed: true,
      });
      expect(await count("artifacts")).toBe(before);
    },
    T,
  );
});

describe("at the same time", () => {
  it(
    "two changes on the same revision: one made, the other artifact_outdated",
    async () => {
      const { id, token } = await created();
      const results = await Promise.allSettled([
        artifactUpdate(call({ artifact: id, base_rev: token, spec: { ...SPEND, title: "One" } })),
        artifactUpdate(call({ artifact: id, base_rev: token, spec: { ...SPEND, title: "Two" } })),
      ]);
      const made = results.filter((r) => r.status === "fulfilled");
      const refused = results.filter(
        (r) => r.status === "rejected" && (r.reason as ContractError).code === "artifact_outdated",
      );
      expect([made.length, refused.length]).toEqual([1, 1]);
      expect(await count("artifact_revisions", "artifact_id = $1", [id])).toBe(2);
    },
    T,
  );

  it(
    "the same creation twice at once: one Artifact, the other a replay of it",
    async () => {
      const before = await count("artifacts");
      const p = { slot: "money", spec: SPEND };
      const [a, b] = (await Promise.all([
        artifactCreate(call(p, { task: "twice" })),
        artifactCreate(call(p, { task: "twice" })),
      ])) as Loose[];
      expect(a.artifact.id).toBe(b.artifact.id);
      expect([a.replayed, b.replayed].filter((x) => x === true)).toHaveLength(1);
      expect(await count("artifacts")).toBe(before + 1);
    },
    T,
  );
});
