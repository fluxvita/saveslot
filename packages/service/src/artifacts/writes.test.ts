// The writes of Artifacts (04-contract §18 «Writes»; 12-artifacts/01-spec-format «Validation»,
// 04-lifecycle): create, update, restore and delete on a local tenant, as the user session.
// Fictional data.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalize, type StorageBackend, schemaDraft, write } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "../app-storage.ts";
import type { ArtifactRegister } from "../artifact-register.ts";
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

/** A transaction's statements, as the writes use them. */
type AppTxLike = { query(sql: string, params?: unknown): Promise<unknown> };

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

const served = (
  o: { store?: LocalTenant["store"]; register?: ArtifactRegister } = {},
): ServedTenant => ({
  tenant: t.tenant,
  store: o.store ?? t.store,
  anchor: t.anchor,
  connections: {} as never,
  artifacts: {
    mode: "local",
    role: DEFAULT_APP_ROLE,
    intervals: new CheckIntervals(),
    register: o.register ?? register,
  },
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
        reason: "missing",
        param: "spec",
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
          for (let r = 2; r <= 100; r++)
            await a.query(
              `INSERT INTO ${S}.artifact_revisions SELECT artifact_id, $2, spec, baselines, principal, at, note FROM ${S}.artifact_revisions WHERE artifact_id = $1 AND rev = 1`,
              [id, r],
            );
          await a.query(`UPDATE ${S}.artifacts SET rev = 100 WHERE id = $1`, [id]);
        }),
      );
      await artifactUpdate(call({ artifact: id, base_rev: "100.0", spec: SPEND }));
      // 04-lifecycle §1: the latest 100, written out (not the constant, which a test must pin).
      expect(REVISIONS_KEPT).toBe(100);
      expect(await count("artifact_revisions", "artifact_id = $1", [id])).toBe(100);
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

// A web session's writes keep to the display part (04-contract §18; 13-web-viewer/02-sessions §3).
describe("a web session's update and restore", () => {
  // As runOperation gives it the web viewer's session: its reads unrecorded.
  const asWeb = (params: Record<string, unknown>, task?: string): ArtifactCall => {
    const c = call(params, task !== undefined ? { task } : {});
    return { ...c, ctx: { ...c.ctx, reads_unrecorded: true }, web: true };
  };
  const changedQuery = {
    ...SPEND,
    queries: { ...SPEND.queries, total: { sql: "SELECT max(amount) AS total FROM spend" } },
  };

  it(
    "the display part changed: a new revision; the query part, by a Spec, a patch or a restore: queries_need_agent, nothing written",
    async () => {
      const { id, token } = await created();
      const kept = (await origins(id)).length;
      const shown = (await artifactUpdate(
        asWeb({ artifact: id, base_rev: token, spec: { ...SPEND, title: "Shown" } }),
      )) as Loose;
      expect(shown.rev).toBe(2);
      // Its save's trial run leaves no read record (13-web-viewer/02-sessions §1).
      expect((await origins(id)).length).toBe(kept);
      const refused = { code: "invalid_argument", reason: "queries_need_agent" };
      expect(
        await refusal(artifactUpdate(asWeb({ artifact: id, base_rev: "2.0", spec: changedQuery }))),
      ).toMatchObject(refused);
      expect(
        await refusal(
          artifactUpdate(
            asWeb({
              artifact: id,
              base_rev: "2.0",
              patch: [{ op: "replace", path: "/queries/total/sql", value: "SELECT 1 AS total" }],
            }),
          ),
        ),
      ).toMatchObject(refused);
      // A revision with another query part, made by the user session; the web session cannot go
      // back to the first.
      await artifactUpdate(call({ artifact: id, base_rev: "2.0", spec: changedQuery }));
      expect(
        await refusal(artifactRestore(asWeb({ artifact: id, base_rev: "3.0", to_rev: 1 }))),
      ).toMatchObject(refused);
      // To one with the same query part: done.
      expect(
        ((await artifactRestore(asWeb({ artifact: id, base_rev: "3.0", to_rev: 3 }))) as Loose).rev,
      ).toBe(4);
      const got = (await artifactGet(call({ artifact: id }))) as Loose;
      expect(got.revisions.map((r: Loose) => [r.rev, r.queries_same])).toEqual([
        [4, true],
        [3, true],
        [2, false],
        [1, false],
      ]);
    },
    T,
  );

  it(
    "a change of the parameters alone is a change of the query part: by a Spec, a patch and a restore",
    async () => {
      const withParam = {
        ...SPEND,
        params: {
          day: {
            kind: "choice",
            label: "Day",
            value_type: "text",
            options: [
              { value: "all", label: "All" },
              { value: "mon", label: "Monday" },
            ],
            default: "all",
          },
        },
      };
      const made = (await artifactCreate(call({ slot: "money", spec: withParam }))) as Loose;
      const id = made.artifact.id as string;
      const token = made.artifact.rev_token as string;
      const otherDefault = {
        ...withParam,
        params: { day: { ...withParam.params.day, default: "mon" } },
      };
      const refused = { code: "invalid_argument", reason: "queries_need_agent" };
      expect(
        await refusal(artifactUpdate(asWeb({ artifact: id, base_rev: token, spec: otherDefault }))),
      ).toMatchObject(refused);
      expect(
        await refusal(
          artifactUpdate(
            asWeb({
              artifact: id,
              base_rev: token,
              patch: [{ op: "replace", path: "/params/day/default", value: "mon" }],
            }),
          ),
        ),
      ).toMatchObject(refused);
      // The user session changes it; the web session cannot restore the first.
      await artifactUpdate(call({ artifact: id, base_rev: token, spec: otherDefault }));
      expect(
        await refusal(artifactRestore(asWeb({ artifact: id, base_rev: "2.0", to_rev: 1 }))),
      ).toMatchObject(refused);
    },
    T,
  );

  it(
    "checked before the request key is looked up: a user session's update under a key, sent again by a web session, is refused, not replayed",
    async () => {
      const { id, token } = await created();
      const params = {
        artifact: id,
        base_rev: token,
        spec: changedQuery,
        idempotency_key: "k-web",
      };
      const first = (await artifactUpdate(call(params, { task: "same-task" }))) as Loose;
      expect(first.rev).toBe(2);
      expect(await refusal(artifactUpdate(asWeb(params, "same-task")))).toMatchObject({
        code: "invalid_argument",
        reason: "queries_need_agent",
      });
      // The user session's own resend: replayed.
      expect(((await artifactUpdate(call(params, { task: "same-task" }))) as Loose).replayed).toBe(
        true,
      );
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
        attempt: expect.stringMatching(/^[0-9A-Z]{16}$/),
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

describe("artifact.delete: the register and the row's lock", () => {
  /** `t.store`, its write transactions run on a transaction whose statements `wrap` may change. */
  const storeWith = (wrap: (tx: AppTxLike) => AppTxLike, after?: () => void) =>
    new Proxy(t.store, {
      get(target, k) {
        if (k === "write")
          return async <R>(fn: (tx: AppTxLike) => Promise<R>) => {
            const r = await target.write((tx) => fn(wrap(tx as unknown as AppTxLike)));
            after?.();
            return r;
          };
        const v = Reflect.get(target, k);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
  const entryOf = async (id: string) =>
    (await register.read(t.tenant)).entries.find((e) => e.artifact === id);

  it(
    "a failure in the transaction after the intent: the intent taken back, nothing deleted",
    async () => {
      const { id, token } = await created();
      const failing = storeWith((tx) => ({
        query: (sql: string, params?: unknown) => {
          if (sql.includes("artifact_requests VALUES"))
            return Promise.reject(new Error("PROBE the disk is full"));
          return tx.query(sql, params);
        },
      }));
      await expect(
        artifactDelete(
          call({ artifact: id, base_rev: token }, { tenant: served({ store: failing as never }) }),
        ),
      ).rejects.toThrow("PROBE the disk is full");
      expect(await entryOf(id)).toBeUndefined();
      expect(await count("artifacts", "id = $1", [id])).toBe(1);
    },
    T,
  );

  it(
    "a definite failure after the transaction's work (rolled back): the intent taken back first, then the error",
    async () => {
      const { id, token } = await created();
      // The work done, then the transaction fails as a serialization failure at COMMIT would.
      const rolledBack = new Proxy(t.store, {
        get(target, k) {
          if (k === "write")
            return async <R>(fn: (tx: AppTxLike) => Promise<R>) =>
              target.write(async (tx) => {
                await fn(tx as unknown as AppTxLike);
                throw Object.assign(new Error("PROBE rolled back"), { code: "transaction_failed" });
              });
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      await expect(
        artifactDelete(
          call(
            { artifact: id, base_rev: token },
            { tenant: served({ store: rolledBack as never }) },
          ),
        ),
      ).rejects.toThrow("PROBE rolled back");
      expect(await entryOf(id)).toBeUndefined();
      expect(await count("artifacts", "id = $1", [id])).toBe(1);
    },
    T,
  );

  it(
    "two attempts in the same millisecond: the first's withdrawal leaves the second's intent alone",
    async () => {
      const { id, token } = await created();
      const SAME = "2026-12-12T17:31:00.000Z";
      // The second attempt stops between its commit and ④: its intent is all the register has.
      const stops: ArtifactRegister = {
        read: (x) => register.read(x),
        put: (x, e) => register.put(x, e),
        remove: (x, a) => register.remove(x, a),
        setRedeletedUpTo: (x, n) => register.setRedeletedUpTo(x, n),
        correct: async (x, w, to) => {
          if (to === "deleted") throw new Error("PROBE stopped before ④");
          return register.correct(x, w, to);
        },
      };
      // The first fails after its intent; its withdrawal lands after the second wrote its own.
      let second: Promise<unknown> | undefined;
      const late: ArtifactRegister = {
        read: (x) => register.read(x),
        put: (x, e) => register.put(x, e),
        remove: (x, a) => register.remove(x, a),
        setRedeletedUpTo: (x, n) => register.setRedeletedUpTo(x, n),
        correct: async (x, w, to) => {
          if (to === undefined) {
            second = artifactDelete(
              call(
                { artifact: id, base_rev: token },
                { now: SAME, tenant: served({ register: stops }) },
              ),
            ).catch((e: Error) => e.message);
            await second;
          }
          return register.correct(x, w, to);
        },
      };
      const failing = new Proxy(t.store, {
        get(target, k) {
          if (k === "write")
            return async <R>(fn: (tx: AppTxLike) => Promise<R>) =>
              target.write(async (tx) => {
                await fn(tx as unknown as AppTxLike);
                throw Object.assign(new Error("PROBE first rolled back"), {
                  code: "transaction_failed",
                });
              });
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      await expect(
        artifactDelete(
          call(
            { artifact: id, base_rev: token },
            { now: SAME, tenant: served({ store: failing as never, register: late }) },
          ),
        ),
      ).rejects.toThrow("PROBE first rolled back");
      expect(await second).toBe("PROBE stopped before ④");
      // The second committed: no Artifact, and the register still holds its intent.
      expect(await count("artifacts", "id = $1", [id])).toBe(0);
      expect(await entryOf(id)).toMatchObject({ at: SAME, state: "intent" });
    },
    T,
  );

  it(
    "a commit whose outcome is not known: the intent kept, for the next opening to judge",
    async () => {
      const { id, token } = await created();
      const unknown = new Proxy(t.store, {
        get(target, k) {
          if (k === "write")
            return async <R>(fn: (tx: AppTxLike) => Promise<R>) => {
              await target.write((tx) => fn(tx as unknown as AppTxLike));
              throw Object.assign(new Error("PROBE commit unknown"), { code: "commit_unknown" });
            };
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      await expect(
        artifactDelete(
          call({ artifact: id, base_rev: token }, { tenant: served({ store: unknown as never }) }),
        ),
      ).rejects.toThrow("PROBE commit unknown");
      expect(await entryOf(id)).toMatchObject({ state: "intent" });
      expect(await count("artifacts", "id = $1", [id])).toBe(0);
    },
    T,
  );

  it(
    "an update committed between the deletion's first check and its transaction: artifact_outdated, nothing deleted, no entry",
    async () => {
      const { id, token } = await created();
      let once = false;
      // The update commits just before the deletion's transaction begins.
      const racing = new Proxy(t.store, {
        get(target, k) {
          if (k === "write")
            return async <R>(fn: (tx: AppTxLike) => Promise<R>) => {
              if (!once) {
                once = true;
                await artifactUpdate(call({ artifact: id, base_rev: token, spec: SPEND }));
              }
              return target.write((tx) => fn(tx as unknown as AppTxLike));
            };
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      // The intent comes only after the lock and the check under it (04-lifecycle §2 ① ②): a
      // deletion refused there writes none, so it can never overwrite another's.
      const puts: string[] = [];
      const spy: ArtifactRegister = {
        ...register,
        read: (x) => register.read(x),
        remove: (x, a) => register.remove(x, a),
        correct: (x, w, to) => register.correct(x, w, to),
        setRedeletedUpTo: (x, n) => register.setRedeletedUpTo(x, n),
        put: (x, e) => {
          puts.push(e.state);
          return register.put(x, e);
        },
      };
      expect(
        await refusal(
          artifactDelete(
            call(
              { artifact: id, base_rev: token },
              { tenant: served({ store: racing as never, register: spy }) },
            ),
          ),
        ),
      ).toMatchObject({ code: "artifact_outdated", current_rev: 2 });
      expect(puts).toEqual([]);
      expect(await count("artifact_revisions", "artifact_id = $1", [id])).toBe(2);
      expect(await entryOf(id)).toBeUndefined();
    },
    T,
  );

  it(
    "committed, its entry found changed by another (correct gives false): the register says deleted all the same",
    async () => {
      const { id, token } = await created();
      const unaware: ArtifactRegister = {
        read: (x) => register.read(x),
        put: (x, e) => register.put(x, e),
        remove: (x, a) => register.remove(x, a),
        setRedeletedUpTo: (x, n) => register.setRedeletedUpTo(x, n),
        // As a correction that found another entry in its place: nothing done.
        correct: async (x, w, to) => (to === "deleted" ? false : register.correct(x, w, to)),
      };
      await artifactDelete(
        call({ artifact: id, base_rev: token }, { tenant: served({ register: unaware }) }),
      );
      expect(await entryOf(id)).toMatchObject({ state: "deleted" });
    },
    T,
  );

  it.each([
    ["two deletions of one Artifact", false],
    ["the same deletion sent again while the first is under way", true],
  ])(
    "%s at once: deleted once, and the register says deleted",
    async (_n, same) => {
      for (let round = 0; round < 5; round++) {
        const { id, token } = await created();
        const task = `twice-${round}`;
        const results = await Promise.allSettled([
          artifactDelete(
            call({ artifact: id, base_rev: token }, { now: "2026-12-12T17:30:01.000Z", task }),
          ),
          artifactDelete(
            call(
              { artifact: id, base_rev: token },
              same
                ? { now: "2026-12-12T17:30:01.000Z", task }
                : { now: "2026-12-12T17:30:02.000Z" },
            ),
          ),
        ]);
        const made = results.filter(
          (r) => r.status === "fulfilled" && (r.value as Loose).replayed !== true,
        );
        expect(made).toHaveLength(1);
        for (const r of results)
          if (r.status === "rejected")
            expect(["not_found", "artifact_outdated"]).toContain((r.reason as ContractError).code);
        expect(await count("artifacts", "id = $1", [id])).toBe(0);
        expect(await entryOf(id)).toMatchObject({ state: "deleted" });
      }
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

describe("idempotency: the two windows, the key kept as its hash", () => {
  const T0 = "2026-12-12T18:00:00.000Z";
  const at = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();
  /** A call with the deployment's windows: 10 minutes for a request key, 24 hours for a given key. */
  const windowed = (params: Record<string, unknown>, now: string, task: string): ArtifactCall => ({
    ...call(params, { now, task }),
    ctx: {
      ...localUserContext(t, {
        now,
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
      }),
      task,
    },
  });
  const MIN = 60_000;

  it(
    "a request key: replayed until 10 minutes have passed, a new creation from then on",
    async () => {
      const p = { slot: "money", spec: SPEND };
      const first = (await artifactCreate(windowed(p, T0, "win-r"))) as Loose;
      const inside = (await artifactCreate(windowed(p, at(10 * MIN - 1), "win-r"))) as Loose;
      expect(inside).toMatchObject({ replayed: true, artifact: { id: first.artifact.id } });
      const after = (await artifactCreate(windowed(p, at(10 * MIN), "win-r"))) as Loose;
      expect(after.replayed).toBeUndefined();
      expect(after.artifact.id).not.toBe(first.artifact.id);
    },
    T,
  );

  it(
    "a given key: replayed until 24 hours have passed; kept as `k:` and its SHA-256, never as given",
    async () => {
      const key = "spending-board-for-december";
      const p = { slot: "money", spec: SPEND, idempotency_key: key };
      const first = (await artifactCreate(windowed(p, T0, "win-k1"))) as Loose;
      // Another task, the same key: the key decides.
      const inside = (await artifactCreate(windowed(p, at(24 * 60 * MIN - 1), "win-k2"))) as Loose;
      expect(inside).toMatchObject({ replayed: true, artifact: { id: first.artifact.id } });
      const after = (await artifactCreate(windowed(p, at(24 * 60 * MIN), "win-k3"))) as Loose;
      expect(after.artifact.id).not.toBe(first.artifact.id);
      const hashed = `k:${createHash("sha256").update(key, "utf8").digest("hex")}`;
      // The expired record gave way to the new one under the same key (one per caller and key).
      expect(await count("artifact_requests", "request_key = $1", [hashed])).toBe(1);
      expect(await count("artifact_requests", "request_key LIKE $1", [`%${key}%`])).toBe(0);
    },
    T,
  );
});

describe("the parameters, checked as every operation checks them", () => {
  it(
    "a parameter the write requires and does not have: missing; one of the wrong form: malformed",
    async () => {
      const { id, token } = await created();
      const at = async (p: Promise<unknown>) => {
        const r = (await refusal(p)) as { reason?: unknown; param?: unknown } | undefined;
        return r === undefined ? undefined : `${r.reason} ${r.param}`;
      };
      expect(await at(artifactCreate(call({ spec: SPEND })))).toBe("missing slot");
      expect(await at(artifactCreate(call({ slot: "", spec: SPEND })))).toBe("malformed slot");
      expect(await at(artifactCreate(call({ slot: 7, spec: SPEND })))).toBe("malformed slot");
      expect(await at(artifactCreate(call({ slot: "money" })))).toBe("missing spec");
      expect(await at(artifactUpdate(call({ base_rev: token, spec: SPEND })))).toBe(
        "missing artifact",
      );
      expect(await at(artifactUpdate(call({ artifact: 7, base_rev: token, spec: SPEND })))).toBe(
        "malformed artifact",
      );
      expect(await at(artifactUpdate(call({ artifact: id, spec: SPEND })))).toBe(
        "missing base_rev",
      );
      expect(
        await at(artifactUpdate(call({ artifact: id, base_rev: token, spec: SPEND, patch: [] }))),
      ).toBe("mutually_exclusive patch");
      expect(await at(artifactRestore(call({ artifact: id, base_rev: token })))).toBe(
        "missing to_rev",
      );
      expect(await at(artifactDelete(call({ artifact: id })))).toBe("missing base_rev");
      expect(await at(artifactDelete(call({ base_rev: token })))).toBe("missing artifact");
      // A string that is no Artifact's ID names none: not_found, as one that does not exist.
      expect(
        await refusal(artifactDelete(call({ artifact: "ar_nothing", base_rev: token }))),
      ).toMatchObject({ code: "not_found", reason: "artifact" });
    },
    T,
  );

  it(
    "the slot by its name without ASCII case, as every operation takes it",
    async () => {
      const r = (await artifactCreate(call({ slot: "MONEY", spec: SPEND }))) as Loose;
      expect(r.artifact.slot).toBe(money);
    },
    T,
  );

  it(
    "an idempotency key as the kernel takes it: up to 256 code points, no control characters, well-formed",
    async () => {
      const p = { slot: "money", spec: SPEND };
      const long = "鍵".repeat(256);
      const first = (await artifactCreate(call({ ...p, idempotency_key: long }))) as Loose;
      expect(first.rev).toBe(1);
      for (const key of ["", "鍵".repeat(257), "a\u0007b", "a\ud800b", 7])
        expect(await refusal(artifactCreate(call({ ...p, idempotency_key: key })))).toMatchObject({
          code: "invalid_argument",
          reason: "malformed",
          param: "idempotency_key",
        });
    },
    T,
  );

  it(
    "the same request with its members in another order is the same request (JCS)",
    async () => {
      const { id, token } = await created();
      const op = { op: "replace", path: "/title", value: "Ordered" };
      const reordered = { value: "Ordered", path: "/title", op: "replace" };
      const first = (await artifactUpdate(
        call({ artifact: id, base_rev: token, patch: [op], idempotency_key: "k-jcs" }),
      )) as Loose;
      const again = (await artifactUpdate(
        call({ artifact: id, base_rev: token, patch: [reordered], idempotency_key: "k-jcs" }),
      )) as Loose;
      expect(first.replayed).toBeUndefined();
      expect(again).toMatchObject({ replayed: true, rev: first.rev });
      // A value JCS cannot take is the parameter's that holds it.
      expect(
        await refusal(
          artifactUpdate(
            call({
              artifact: id,
              base_rev: first.artifact.rev_token,
              patch: [{ ...op, value: "a\ud800" }],
            }),
          ),
        ),
      ).toMatchObject({ code: "invalid_argument", reason: "malformed", param: "patch" });
    },
    T,
  );

  it(
    "a request recorded before the upgrade (key and hash over JSON.stringify) replays within its window",
    async () => {
      const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
      const spec = { ...SPEND, title: "Recorded before" };
      // The content as the request records it; JSON.stringify keeps this order, JCS sorts it.
      const content = { op: "create", slot: "money", spec: JSON.stringify(spec), note: null };
      const before = sha(JSON.stringify(content));
      expect(before).not.toBe(sha(canonicalize(content)));
      /** The record of `key` rewritten as the release before recorded it. */
      const recordedBefore = async (key: string, as: { key: string; hash: string }) => {
        expect(await count("artifact_requests", "request_key = $1", [key])).toBe(1);
        await t.store.write((tx) =>
          withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
            a.query(
              `UPDATE ${S}.artifact_requests SET request_key = $2, request_hash = $3 WHERE request_key = $1`,
              [key, as.key, as.hash],
            ),
          ),
        );
        expect(
          await count("artifact_requests", "request_key = $1 AND request_hash = $2", [
            as.key,
            as.hash,
          ]),
        ).toBe(1);
      };

      // A given key: the same key, the hash of before.
      const given = { slot: "money", spec, idempotency_key: "k-before" };
      const first = (await artifactCreate(call(given))) as Loose;
      const k = `k:${sha("k-before")}`;
      await recordedBefore(k, { key: k, hash: before });
      expect(await artifactCreate(call(given))).toMatchObject({
        replayed: true,
        artifact: { id: first.artifact.id },
      });
      // Another request under that key is still another request.
      expect(
        await refusal(artifactCreate(call({ ...given, spec: { ...spec, title: "Other" } }))),
      ).toMatchObject({ code: "invalid_argument", reason: "idempotency_key_reuse" });

      // No key: the request key of before, over the task and the content, is found too.
      const task = "task-before";
      const keyless = { slot: "money", spec };
      const second = (await artifactCreate(call(keyless, { task }))) as Loose;
      const now = `r:${sha(canonicalize([task, canonicalize(content)]))}`;
      const was = { key: `r:${sha(JSON.stringify([task, content]))}`, hash: before };
      await recordedBefore(now, was);
      expect(await artifactCreate(call(keyless, { task }))).toMatchObject({
        replayed: true,
        artifact: { id: second.artifact.id },
      });
    },
    T,
  );
});

describe("the trial run's reads never change the answer", () => {
  /** `t.store` writing reads at once, every such write failing. */
  const failingReads = () =>
    new Proxy(t.store, {
      get(target, k) {
        if (k === "recordReads") return async () => Promise.reject(new Error("PROBE reads"));
        const v = Reflect.get(target, k);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });

  it(
    "kept after the commit, failing: the save is made and answered as made; logged",
    async () => {
      const warned: string[] = [];
      const c = call({ slot: "money", spec: SPEND }, { tenant: served({ store: failingReads() }) });
      const r = (await artifactCreate({ ...c, warn: (e) => warned.push(e) })) as Loose;
      expect(r).toMatchObject({ rev: 1, artifact: { title: "Spending" } });
      expect(warned).toContain("trial_read_not_kept");
    },
    T,
  );

  it(
    "kept with 0 on a refusal, failing: the refusal is the answer, not the failure",
    async () => {
      const bad = {
        ...SPEND,
        blocks: [{ ...SPEND.blocks[0], items: [{ label: "Spent", column: "sum" }] }],
      };
      const warned: string[] = [];
      const c = call({ slot: "money", spec: bad }, { tenant: served({ store: failingReads() }) });
      expect(await refusal(artifactCreate({ ...c, warn: (e) => warned.push(e) }))).toMatchObject({
        code: "validation_failed",
      });
      expect(warned).toContain("trial_read_not_kept");
    },
    T,
  );
});

// The residue clean-up rewrites the kernel's tables in place (02-architecture §7 «How residue is
// cleaned up»); the application-layer schema is not tenant storage and is not among them (§8
// «Application-layer storage»): every Artifact, its revisions and their Specs as stored, stay.
describe("the residue clean-up keeps every Artifact", () => {
  it(
    "every kernel table rewritten in place: the Artifacts, their revisions and stored Specs as they were",
    async () => {
      const a = await created();
      await artifactUpdate(
        call({ artifact: a.id, base_rev: a.token, spec: { ...SPEND, title: "Spending, by day" } }),
      );
      const kept = async () => ({
        artifacts: await count("artifacts"),
        revisions: await count("artifact_revisions"),
        specs: [await storedSpec(a.id, 1), await storedSpec(a.id, 2)].map((r) => r?.spec),
      });
      const before = await kept();
      expect(before.revisions).toBeGreaterThanOrEqual(2);
      const tables = await t.store.read((tx) =>
        tx.query<{ tablename: string }>(
          "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
        ),
      );
      const names = tables.rows.map((r) => r.tablename);
      expect(names).toContain("log_content");
      expect(await t.store.purgeResidue(names)).toEqual({ ok: true });
      expect(await kept()).toEqual(before);
      // And read as the contract gives them.
      const got = (await artifactGet(call({ artifact: a.id }))) as Loose;
      expect([got.artifact.rev, got.total]).toEqual([2, 2]);
    },
    T,
  );
});

describe("the task of an Artifact operation, given as a parameter", () => {
  /** An operation through the service, as HTTP, MCP and the command line send it: no task in the context. */
  const run = (operation: string, params: Record<string, unknown>) =>
    runOperation({
      tenant: served(),
      cursors: keys,
      operation: operation as never,
      call: { ctx: localUserContext(t, { now: NOW }), params, scopes: [] },
      warn: () => {},
    });
  const tasksOf = async (id: string) => {
    const { readBufferOf } = await import("@fluxvita/saveslot-kernel");
    const written = await t.store.read(
      async (tx) =>
        (
          await tx.query<{ task: string | null; origin: { artifact?: string } | null }>(
            "SELECT task, origin FROM read_log WHERE origin IS NOT NULL",
          )
        ).rows,
    );
    return [...written, ...readBufferOf(t.store).entries()]
      .filter((r) => r.origin?.artifact === id)
      .map((r) => r.task);
  };

  it(
    "is the call's: its reads are recorded under it, and an operation with another task is another request",
    async () => {
      const r = (await run("artifact.create", {
        slot: "money",
        spec: SPEND,
        task: "spending board",
      })) as Loose;
      expect(new Set(await tasksOf(r.artifact.id))).toEqual(new Set(["spending board"]));
      await run("artifact.get", { artifact: r.artifact.id, evaluate: true, task: "a look" });
      expect(new Set(await tasksOf(r.artifact.id))).toEqual(new Set(["spending board", "a look"]));
      // The same Spec under another task: another request, not the first one's receipt.
      const again = (await run("artifact.create", {
        slot: "money",
        spec: SPEND,
        task: "another board",
      })) as Loose;
      expect(again.artifact.id).not.toBe(r.artifact.id);
    },
    T,
  );

  it(
    "a task that is not a well-formed label is refused, as every operation's",
    async () => {
      for (const task of ["", "a\u0007bell", "x".repeat(257)])
        for (const operation of ["artifact.list", "artifact.catalog"])
          expect(await refusal(run(operation, { task })), operation).toMatchObject({
            code: "invalid_argument",
            reason: "malformed",
            param: "task",
          });
    },
    T,
  );
});

describe("pages across slots", () => {
  const board = {
    ...SPEND,
    queries: {
      total: {
        sql: "SELECT sum(a.amount) AS total FROM money.spend a JOIN exercise.sessions b ON a.day=b.day",
      },
    },
    blocks: [SPEND.blocks[0]],
  };
  const make = () => call({ slot: "money", additional_slots: ["exercise"], spec: board });
  let second: `sl_${string}`;
  beforeAll(async () => {
    const ctx = localUserContext(t, { now: NOW });
    second = (
      (await schemaDraft(t.store, ctx, {
        document: {
          slot: "exercise",
          base_version: null,
          timezone: "Asia/Shanghai",
          tables: [
            {
              name: "sessions",
              kind: "base",
              description: "one per session",
              time: { type: "none" },
              fields: [{ name: "day", type: "date", description: "day" }],
            },
          ],
        },
      } as never)) as Loose
    ).slot_id;
    await write(t.store, ctx, {
      sv: 1,
      evidence: [{ kind: "user_message", text: "exercise" }],
      ops: [{ table: "exercise.sessions", intent: "insert", set: { day: "2026-12-10" } }],
    } as never);
  }, T);
  function tracedReads() {
    const counts = { statements: 0, evaluations: 0 };
    const store = new Proxy(t.store, {
      get(target, prop) {
        if (prop === "read")
          return async (f: Parameters<typeof t.store.read>[0]) => {
            const result = (await target.read((tx) =>
              f(
                new Proxy(tx, {
                  get(raw, key) {
                    if (key === "query")
                      return (...args: Parameters<typeof raw.query>) => {
                        counts.statements++;
                        return raw.query(...args);
                      };
                    return Reflect.get(raw, key, raw);
                  },
                }),
              ),
            )) as Loose;
            if (result?.result?.sv && result.result.rows) counts.evaluations++;
            return result;
          };
        const v = Reflect.get(target, prop, target);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    return { counts, tenant: served({ store }) };
  }

  it(
    "checks receipt visibility in a fixed number of statements across twenty pages",
    async () => {
      const { deletionArtifacts } = await import("./affected.ts");
      const pages: Loose[] = [];
      const ctx = { ...make().ctx, actor: "c_full" as const };
      const measure = async (n: number) => {
        while (pages.length < n) pages.push(((await artifactCreate(make())) as Loose).artifact);
        const { counts, tenant } = tracedReads();
        const items = await deletionArtifacts(
          tenant,
          second,
          "deletion_preview",
          () => {},
          ctx as never,
        );
        expect(items).toEqual(
          pages
            .map(({ id }) => ({ id, title: board.title }))
            .sort((a, b) => (a.id < b.id ? -1 : 1)),
        );
        return counts.statements;
      };
      try {
        const one = await measure(1);
        const twenty = await measure(20);
        expect(twenty).toBe(one);
      } finally {
        for (const { id, rev_token } of pages)
          await artifactDelete(call({ artifact: id, base_rev: rev_token }));
      }
    },
    T,
  );

  it(
    "skips unchanged owner results across slots and still evaluates for connections",
    async () => {
      const { artifactEvaluate } = await import("./reads.ts");
      const { id, rev_token } = ((await artifactCreate(make())) as Loose).artifact;
      try {
        const read = { artifact: id };
        const first = (await artifactEvaluate(call(read))) as Loose;
        const { counts, tenant } = tracedReads();
        const result = await artifactEvaluate(
          call({ ...read, if_none_match: first.etag }, { tenant }),
        );
        expect(result).toMatchObject({ not_modified: true });
        expect(counts.evaluations).toBe(0);
        const connection = call({ ...read, if_none_match: first.etag });
        await artifactEvaluate({
          ...connection,
          tenant: served({ store: tenant.store }),
          principal: "connection",
        });
        expect(counts.evaluations).toBe(1);
        await write(t.store, localUserContext(t, { now: NOW }), {
          sv: 1,
          evidence: [{ kind: "user_message", text: "another day" }],
          ops: [{ table: "exercise.sessions", intent: "insert", set: { day: "2026-12-11" } }],
        } as never);
        const after = await artifactEvaluate(
          call({ ...read, if_none_match: first.etag }, { tenant: served({ store: tenant.store }) }),
        );
        expect(after).toHaveProperty("query_versions");
        expect(counts.evaluations).toBe(2);
      } finally {
        await artifactDelete(call({ artifact: id, base_rev: rev_token }));
      }
    },
    T,
  );

  it(
    "evaluates an owner query that reads the clock even when both slots are unchanged",
    async () => {
      const spec = {
        ...board,
        queries: {
          total: {
            sql: "SELECT now() AS at_time, sum(a.amount) AS total FROM money.spend a JOIN exercise.sessions b ON a.day=b.day",
          },
        },
      };
      const { id, rev_token } = ((await artifactCreate(call({ ...make().params, spec }))) as Loose)
        .artifact;
      try {
        const { artifactEvaluate } = await import("./reads.ts");
        const first = (await artifactEvaluate(call({ artifact: id }))) as Loose;
        const { counts, tenant } = tracedReads();
        await artifactEvaluate(call({ artifact: id, if_none_match: first.etag }, { tenant }));
        expect(counts.evaluations).toBe(1);
      } finally {
        await artifactDelete(call({ artifact: id, base_rev: rev_token }));
      }
    },
    T,
  );
  it(
    "keeps both sources, executes the join, checks every source on list, read, replay and restore",
    async () => {
      const request = make();
      const result = (await artifactCreate(request)) as Loose;
      const { id, rev_token } = result.artifact;
      expect(result.artifact.sources.map((x: Loose) => x.slot)).toEqual([money, second]);
      const read = call({ artifact: id, evaluate: true });
      const e = ((await artifactGet(read)) as Loose).evaluation;
      expect(e.queries.total.rows[0][0]).toEqual("12.5");
      expect(Object.keys(e.source_versions)).toHaveLength(2);
      expect(e.query_sources.total).toHaveLength(2);
      const { artifactList, artifactEvaluate, artifactHealth } = await import("./reads.ts");
      const list = call({ slot: second });
      expect(((await artifactList(list)) as Loose).artifacts.map((a: Loose) => a.id)).toEqual([id]);
      const limited = (c: ArtifactCall): ArtifactCall => ({
        ...c,
        principal: "connection",
        ctx: { ...c.ctx, visibility: { kind: "scoped", slots: [{ slot: second }] } },
      });
      expect(await artifactList(limited(list))).toMatchObject({ total: 0, artifacts: [] });
      for (const op of [artifactGet, artifactEvaluate, artifactHealth])
        expect(await refusal(op(limited(read)))).toMatchObject({ code: "not_found" });
      expect(await refusal(artifactCreate(limited(request)))).toMatchObject({ code: "not_found" });
      const { deletionArtifacts } = await import("./affected.ts");
      const scoped = { ...limited(read).ctx, actor: "c_scoped" as const };
      expect(
        await deletionArtifacts(served(), second, "deletion_preview", () => {}, scoped as never),
      ).toEqual([]);
      expect(
        await deletionArtifacts(served(), second, "deletion_preview", () => {}, read.ctx),
      ).toEqual([{ id, title: board.title }]);
      const same = await artifactEvaluate(call({ artifact: id, if_none_match: e.etag }));
      expect(same).toMatchObject({ not_modified: true });
      const updated = (await artifactUpdate(
        call({ artifact: id, base_rev: rev_token, spec: { ...board, title: "New" } }),
      )) as Loose;
      const restored = (await artifactRestore(
        call({ artifact: id, base_rev: updated.artifact.rev_token, to_rev: 1 }),
      )) as Loose;
      expect(restored.artifact.sources).toEqual(result.artifact.sources);
      expect(
        ((await artifactGet(call({ artifact: id, evaluate: true, rev: 2 }))) as Loose).evaluation
          .queries.total.status,
      ).toBe("ok");
      expect(
        await refusal(
          artifactDelete(limited(call({ artifact: id, base_rev: restored.artifact.rev_token }))),
        ),
      ).toMatchObject({ code: "not_found" });
      await artifactDelete(call({ artifact: id, base_rev: restored.artifact.rev_token }));
      expect(await count("artifact_extra_slots")).toBe(0);
    },
    T,
  );
  it(
    "rejects duplicate, unused, invisible and unqualified sources",
    async () => {
      for (const extra of [["money"], ["exercise", "exercise"], [], ["exercise", "missing"]]) {
        expect(
          await refusal(artifactCreate(call({ ...make().params, additional_slots: extra }))),
        ).toBeDefined();
      }
      for (const sql of [
        "SELECT sum(amount) AS total FROM money.spend",
        "SELECT sum(amount) AS total FROM spend JOIN exercise.sessions ON true",
      ]) {
        expect(
          await refusal(
            artifactCreate(
              call({ ...make().params, spec: { ...board, queries: { total: { sql } } } }),
            ),
          ),
        ).toBeDefined();
      }
    },
    T,
  );

  it(
    "suspends every query after removal and recreation of an additional source",
    async () => {
      const { removeSlot } = await import("@fluxvita/saveslot-kernel");
      const { artifactList } = await import("./reads.ts");
      const { slotRemovedArtifacts } = await import("./affected.ts");
      const ctx = localUserContext(t, { now: NOW });
      const createSpare = async () =>
        (
          (await schemaDraft(t.store, call({}).ctx, {
            document: {
              slot: "extra",
              base_version: null,
              timezone: "UTC",
              tables: [
                {
                  name: "notes",
                  kind: "base",
                  description: "notes",
                  time: { type: "none" },
                  fields: [{ name: "note", type: "text", description: "note" }],
                },
              ],
            },
          } as never)) as Loose
        ).slot_id;
      const extra = await createSpare();
      const spec = {
        ...board,
        queries: {
          total: { sql: "SELECT sum(amount) AS total FROM money.spend" },
          other: { sql: "SELECT count(*) AS n FROM extra.notes" },
        },
      };
      const start = call({ slot: "money", additional_slots: ["extra"], spec });
      const { id, rev_token } = ((await artifactCreate(start)) as Loose).artifact;
      await removeSlot(t.store, ctx, { slot_id: extra } as never);
      expect(await slotRemovedArtifacts(served(), extra, () => {}, ctx)).toEqual([
        { id, title: spec.title },
      ]);
      expect(await createSpare()).not.toEqual(extra);
      const read = call({ artifact: id, evaluate: true });
      const owner = (await artifactGet(read)) as Loose;
      expect(owner.artifact.health).toBe("source_removed");
      expect(owner.evaluation.queries).toEqual({
        total: { status: "source_removed" },
        other: { status: "source_removed" },
      });
      expect(await refusal(artifactGet({ ...read, principal: "connection" }))).toMatchObject({
        code: "not_found",
      });
      expect(
        await artifactList({ ...call({ slot: money }), principal: "connection" }).then((r: Loose) =>
          r.artifacts.map((x: Loose) => x.id),
        ),
      ).not.toContain(id);
      await artifactDelete(call({ artifact: id, base_rev: rev_token }));
    },
    T,
  );

  it(
    "refuses a different order of table identities in a saved binding",
    async () => {
      const { id, rev_token } = ((await artifactCreate(make())) as Loose).artifact;
      await t.store.write((tx) =>
        withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
          const result = await a.query<{ query_bindings: { total: string[][] } }>(
            `SELECT query_bindings FROM ${S}.artifact_revisions WHERE artifact_id=$1 AND rev=1`,
            [id],
          );
          const pairs = result.rows[0]?.query_bindings.total;
          expect(pairs).toHaveLength(2);
          await a.query(
            `UPDATE ${S}.artifact_revisions SET query_bindings=$2 WHERE artifact_id=$1`,
            [id, JSON.stringify({ total: pairs?.reverse() })],
          );
        }),
      );
      const ev = ((await artifactGet(call({ artifact: id, evaluate: true }))) as Loose).evaluation;
      expect(ev.queries.total).toMatchObject({
        status: "failed",
        error: { reason: "unknown_name" },
      });
      expect(ev.query_sources).toEqual({});
      expect(ev.query_versions).toEqual({});
      expect(ev).not.toHaveProperty("source_versions");
      expect(
        await refusal(
          artifactUpdate(
            call({ artifact: id, base_rev: rev_token, spec: { ...board, title: "layout" } }),
          ),
        ),
      ).toMatchObject({ code: "validation_failed" });
      const added = {
        ...board,
        queries: {
          ...board.queries,
          other: { sql: "SELECT count(*) AS n FROM exercise.sessions" },
        },
      };
      expect(
        await refusal(artifactUpdate(call({ artifact: id, base_rev: rev_token, spec: added }))),
      ).toMatchObject({ code: "validation_failed" });
      await t.store.write((tx) =>
        withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
          await a.query(`UPDATE ${S}.artifact_extra_slots SET slot_id=$2 WHERE artifact_id=$1`, [
            id,
            "sl_invalid",
          ]);
        }),
      );
      await expect(artifactGet(call({ artifact: id, evaluate: true }))).rejects.toThrow(
        "inconsistent Artifact source bindings",
      );
      await t.store.write((tx) =>
        withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
          await a.query(`UPDATE ${S}.artifact_extra_slots SET slot_id=$2 WHERE artifact_id=$1`, [
            id,
            second,
          ]);
        }),
      );
      await artifactDelete(call({ artifact: id, base_rev: rev_token }));
    },
    T,
  );
  it(
    "a switch between queries changes the tag but gives no common schema version",
    async () => {
      const spec = {
        ...board,
        queries: { total: board.queries.total, second: board.queries.total },
        blocks: [board.blocks[0], { ...board.blocks[0], id: "again", query: "second" }],
      };
      const res = (await artifactCreate(
        call({ slot: "money", additional_slots: ["exercise"], spec }),
      )) as Loose;
      const { artifactEvaluate } = await import("./reads.ts");
      const { catalog } = await import("@fluxvita/saveslot-kernel");
      const context = () => localUserContext(t, { now: NOW });
      const before = (await catalog(t.store, context(), {
        level: "schema",
        slot: "exercise",
      })) as Loose;
      const input = { artifact: res.artifact.id };
      const first = (await artifactEvaluate(call(input))) as Loose;
      let switched = false;
      const actual: number[] = [];
      const store = new Proxy(t.store, {
        get(target, prop) {
          if (prop === "read")
            return async (f: Parameters<typeof t.store.read>[0]) => {
              const ans = (await t.store.read(f)) as Loose;
              if (ans?.result?.sv && ans.result.rows) {
                actual.push(ans.result.sv.exercise);
                if (!switched) {
                  switched = true;
                  const doc = structuredClone(before.document);
                  doc.tables[0].description = "one workout";
                  const change = await schemaDraft(t.store, context(), { document: doc });
                  expect(change).toMatchObject({ outcome: "applied", sv: 2 });
                }
              }
              return ans;
            };
          const v = Reflect.get(target, prop, target);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      const result = (await artifactEvaluate({
        // Force an evaluation so a schema switch can occur between the two queries.
        ...call(input, { tenant: served({ store }) }),
        web: true,
      })) as Loose;
      expect(switched).toBe(true);
      expect(actual).toEqual([1, 2]);
      expect(result.queries).toEqual(first.queries);
      expect(result.etag).not.toEqual(first.etag);
      expect(result).not.toHaveProperty("source_versions");
      expect(result.query_versions).toEqual({
        total: { [money]: 1, [second]: 1 },
        second: { [money]: 1, [second]: 2 },
      });
      const next = (await artifactEvaluate(
        call({ ...input, if_none_match: result.etag }),
      )) as Loose;
      expect(next.source_versions).toEqual({ [money]: 1, [second]: 2 });
      expect(next.etag).not.toEqual(result.etag);
    },
    T,
  );
});
