// Blocks deletions of earlier versions left (03-deletion «Clearing what earlier versions left»), on
// logs 0.7.2 wrote (left-blocks-sample-make.test.ts made
// packages/test-backend/fixtures/left-blocks/v0.7.2/): `log.verify` lists those blocks and no other,
// `values.repair` clears them once asked and confirmed, a second run finds nothing, and the log
// cleared replays and imports to the same state.

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  executeDeletion,
  importIntoStaging,
  logVerify,
  pending,
  previewDeletion,
  query,
  type ReadTx,
  reconcileLog,
  repairValues,
  restoreTenant,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 180_000;
const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/left-blocks/v0.7.2");
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
/** The blocks the release left, told apart by the maker, not by the rule under test. */
const LEFT = JSON.parse(readFileSync(join(SAMPLES, "left.json"), "utf8")) as Record<
  string,
  string[]
>;
const KIND: Record<string, string> = {
  key: "group_key",
  confirmation: "decision",
  summary: "summary",
};

let s: ReusableStore;
let scratch: ReusableStore;
let root: string;
beforeAll(async () => {
  s = await openReusable("saveslot-left-blocks-");
  scratch = await openReusable("saveslot-left-blocks-scratch-");
  root = mkdtempSync(join(tmpdir(), "saveslot-left-blocks-anchor-"));
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(root, { recursive: true, force: true });
}, T);
let minute = 0;
let anchors = 0;
let anchor: ReturnType<typeof openFileAnchorStore>;
beforeEach(async () => {
  await s.reset();
  await scratch.reset();
  anchor = openFileAnchorStore(join(root, `${++anchors}.json`));
}, T);

const now = () =>
  new Date(Date.parse("2027-06-01T08:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "t",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const rows = async (sql: string, params: readonly unknown[] = []): Promise<Any[]> =>
  (await s.store.read((tx: ReadTx) => tx.query(sql, params as never))).rows as Any[];

/** The export `name`: a history's, or one of before a step of it, `<history>.before-<step>`. */
const sample = (name: string): string[] =>
  gunzipSync(readFileSync(join(SAMPLES, `${name}.ndjson.gz`)))
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");
const load = (name: string) => loadLines(sample(name));
async function loadLines(lines: readonly string[]): Promise<void> {
  const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(lines) });
  await appendImportEvent(s.store, {
    user: USER as never,
    tenant: TENANT as never,
    manifest,
    now: now() as never,
  });
}
/** What `log.verify` lists, as `<seq> <path>`. */
async function listed(): Promise<string[]> {
  const r = await logVerify(s.store, ctx());
  if (r.left_blocks === undefined || "failed" in r.left_blocks) throw new Error("not worked out");
  expect(r.chain).toEqual({ intact: true });
  for (const b of r.left_blocks.left) expect(b.kind).toBe(KIND[b.path]);
  return r.left_blocks.left.map((b) => `${b.seq} ${b.path}`);
}
const exported = async (): Promise<string[]> => {
  const out: string[] = [];
  await s.store.read((tx: ReadTx) =>
    writeExport(tx, { exportedAt: now() as never }, async (l) => {
      out.push(l.replace(/\n$/, ""));
    }),
  );
  return out;
};
/** The rows, with their values and versions. */
const budget = async (): Promise<Any[]> =>
  ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows;
const repair = (input: { left?: boolean; confirm?: string }, register = true) =>
  repairValues(s.store, ctx(), input, register ? { anchor } : {});

describe.each(Object.keys(LEFT))("%s", (name) => {
  it(
    "listed, cleared once confirmed, and nothing the second time",
    async () => {
      await load(name);
      const left = LEFT[name] as string[];
      expect(await listed()).toEqual(left);
      const shown = await repair({ left: true });
      expect((shown.left ?? []).map((b) => `${b.seq} ${b.path}`)).toEqual(left);
      expect(shown.confirm === undefined).toBe(left.length === 0);
      if (shown.confirm === undefined) return;
      const derived = await rows("SELECT partition_id, group_key FROM partitions ORDER BY 1");
      const live = await budget();
      const done = await repair({ left: true, confirm: shown.confirm });
      expect(done.cleared?.length).toBeGreaterThan(0);
      expect(done.repaired).toEqual([]);
      expect(await listed()).toEqual([]);
      const tail = await rows("SELECT max(seq)::int AS seq FROM log_events");
      const again = await repair({ left: true });
      expect(again).toEqual({ wrong: [] });
      expect(await rows("SELECT max(seq)::int AS seq FROM log_events")).toEqual(tail);
      // The deleted word is nowhere in an export, nor in a mapping.
      const lines = await exported();
      if (left.some((x) => x.endsWith(" key")))
        expect(lines.filter((l) => l.includes("marmalade"))).toEqual([]);
      const after = await rows("SELECT partition_id, group_key FROM partitions ORDER BY 1");
      expect(after.filter((p) => (p.group_key ?? "").includes("marmalade"))).toEqual([]);
      // Every other group keeps its mapping, and no row changed.
      expect(after.filter((p) => p.group_key !== null)).toEqual(
        derived.filter((p) => p.group_key !== null && !p.group_key.includes("marmalade")),
      );
      expect(await budget()).toEqual(live);
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
      // The deletions made up for are in the registry, as carried out.
      const made = await rows(
        "SELECT id FROM deletions WHERE state = 'executed' ORDER BY confirmed_seq DESC LIMIT $1",
        [done.cleared?.length],
      );
      const registry = (await anchor.read(TENANT as never)).deletions;
      for (const d of made)
        expect(registry.find((e) => e.deletion === d.id)?.state).toBe("executed");
    },
    T,
  );
});

it(
  "a caller that does not ask for them neither sees nor clears them",
  async () => {
    await load("overlap");
    expect(await repair({})).toEqual({ wrong: [] });
    const { confirm } = await repair({ left: true });
    await expect(repair({ confirm: confirm as string })).rejects.toMatchObject({
      code: "confirmation_mismatch",
    });
    expect(await listed()).toEqual(LEFT["overlap"]);
  },
  T,
);

it(
  "what is left changed since it was shown: nothing is written",
  async () => {
    await load("overlap");
    const { confirm } = await repair({ left: true });
    // Cleared meanwhile, by another client.
    const meanwhile = await repair({ left: true });
    await repair({ left: true, confirm: meanwhile.confirm as string });
    const tail = await rows("SELECT max(seq)::int AS seq FROM log_events");
    await expect(repair({ left: true, confirm: confirm as string })).rejects.toMatchObject({
      code: "confirmation_mismatch",
      detail: { reason: "changed" },
    });
    expect(await rows("SELECT max(seq)::int AS seq FROM log_events")).toEqual(tail);
  },
  T,
);

describe("a backup from before the clearing", () => {
  const restore = () =>
    restoreTenant({ store: s.store, anchor, tenant: TENANT as never, now: now() as never });

  it.each(Object.keys(LEFT).filter((name) => (LEFT[name] as string[]).length > 0))(
    "%s: the restore clears them again, from the registry",
    async (name) => {
      await load(name);
      await reconcileAnchor();
      const { confirm } = await repair({ left: true });
      await repair({ left: true, confirm: confirm as string });
      // The storage as it was before, the anchor as it is now.
      await s.reset();
      await load(name);
      const r = await restore();
      expect(r.leftBlocks).toBe(0);
      expect(r.deletions.executed).toHaveLength(1);
      expect(await listed()).toEqual([]);
      if (name !== "decision")
        expect((await exported()).filter((l) => l.includes("marmalade"))).toEqual([]);
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
    },
    T,
  );

  /** Restored with nothing left, the same as its replay, and no deleted word in an export. */
  async function clean(r: Awaited<ReturnType<typeof restore>>, name: string): Promise<void> {
    expect(r.leftBlocks).toBe(0);
    expect(await listed()).toEqual([]);
    if (name !== "decision")
      expect((await exported()).filter((l) => l.includes("marmalade"))).toEqual([]);
    await scratch.reset();
    expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
  }
  const clear = async (register = true) => {
    const { confirm } = await repair({ left: true }, register);
    await repair({ left: true, confirm: confirm as string }, register);
  };

  /**
   * The registry as far as it is of the backup's events, which end at `end`. Left out: the restore's
   * count an entry was marked at, and what is of events the restores wrote, each after the highest
   * `seq` there was: the confirmations made again, and the derived writes of one that the next lists.
   */
  const registry = async (end: number) =>
    (await anchor.read(TENANT as never)).deletions.map(
      ({ absentAtRestore: _, confirmedSeq: __, positions, places, ...e }) => ({
        ...e,
        positions: positions.filter((p) => p.seq <= end),
        places: places?.filter((x) => x.seq <= end),
      }),
    );
  /** The rows, without their `ver`, which has the restore's count. */
  const values = async () => (await budget()).map(({ ver: _, ...row }) => row);

  it.each(Object.keys(LEFT).filter((name) => (LEFT[name] as string[]).length > 0))(
    "%s, a backup of before each step restored three times, in one order and the other: the same every time",
    async (name) => {
      await load(name);
      await reconcileAnchor();
      await clear();
      const backups = [...backupsOf(name), name];
      expect(backups.length).toBeGreaterThan(3);
      const put = async (lines: readonly string[], upto?: number) => {
        await s.reset();
        await loadLines(lines);
        const end = upto ?? Number((await rows("SELECT max(seq) AS seq FROM log_events"))[0].seq);
        await clean(await restore(), name);
        return { end, registry: await registry(end), rows: await values() };
      };
      for (const backup of backups) {
        const first = await put(sample(backup));
        expect(await put(sample(backup)), backup).toEqual(first);
        expect(await put(sample(backup)), backup).toEqual(first);
        // What was restored, as a backup of its own.
        expect((await put(await exported(), first.end)).registry, backup).toEqual(first.registry);
      }
      for (const backup of backups.toReversed()) await put(sample(backup));
    },
    2 * T,
  );

  it.each(Object.keys(LEFT).filter((name) => (LEFT[name] as string[]).length > 0))(
    "%s: cleared again between two restores",
    async (name) => {
      await load(name);
      await reconcileAnchor();
      // The registry has nothing of the first clearing, so the restore leaves them.
      await clear(false);
      await s.reset();
      await load(name);
      expect((await restore()).leftBlocks).toBe((LEFT[name] as string[]).length);
      const between = await exported();
      await clear();
      for (const lines of [between, sample(name), await exported(), between]) {
        await s.reset();
        await loadLines(lines);
        await clean(await restore(), name);
      }
    },
    T,
  );

  const backupsOf = (name: string): string[] =>
    readdirSync(SAMPLES)
      .filter((f) => f.startsWith(`${name}.before-`))
      .map((f) => f.replace(".ndjson.gz", ""))
      .sort();

  /** Each of `backups` restored, stopped after each entry written in turn, then whole. */
  async function stoppedAnywhere(backups: readonly string[], name: string): Promise<void> {
    const registered = readFileSync(join(root, `${anchors}.json`));
    let stops = 0;
    for (const backup of backups)
      for (let k = 1; ; k++) {
        await s.reset();
        await load(backup);
        const at = join(root, `${++anchors}.json`);
        writeFileSync(at, registered);
        const real = openFileAnchorStore(at);
        anchor = real;
        let puts = 0;
        const stopping = new Proxy(real, {
          get: (target, p) => {
            const fn = Reflect.get(target, p);
            if (typeof fn !== "function") return fn;
            return async (...args: unknown[]) => {
              const r = await fn.apply(target, args);
              if (p === "putDeletion" && ++puts === k) throw new Error("stopped here");
              return r;
            };
          },
        });
        const stopped = await restoreTenant({
          store: s.store,
          anchor: stopping,
          tenant: TENANT as never,
          now: now() as never,
        }).then(
          () => false,
          (e: unknown) => {
            if (puts < k) throw e;
            return true;
          },
        );
        if (!stopped) break;
        stops++;
        await clean(await restore(), name);
      }
    expect(stops).toBeGreaterThan(backups.length);
  }

  it.each(Object.keys(LEFT).filter((name) => (LEFT[name] as string[]).length > 0))(
    "%s: a restore stopped after any entry of the registry is written is finished by the next",
    async (name) => {
      await load(name);
      await reconcileAnchor();
      await clear();
      await stoppedAnywhere([...backupsOf(name), name], name);
    },
    2 * T,
  );

  it(
    "another deletion confirmed after the clearing while one on the same row waits: an order is found",
    async () => {
      await load("waiting");
      await reconcileAnchor();
      await clear();
      // The second row's own sentence: its deletion is confirmed while that of both rows waits.
      const [source] = await rows(
        "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE '%said five%'",
      );
      const { binding } = await previewDeletion(s.store, { sources: [source.id] });
      await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_five" } as never);
      const pending = (await anchor.read(TENANT as never)).deletions.filter(
        (e) => e.state === "pending",
      );
      expect(pending).toHaveLength(2);
      for (const e of pending)
        await executeDeletion(s.store, anchor, {
          tenant: TENANT,
          id: e.deletion,
          now: now(),
        } as never);
      const backups = [...backupsOf("waiting"), "waiting"];
      for (const backup of [...backups, ...backups.toReversed()]) {
        await s.reset();
        await load(backup);
        await clean(await restore(), "waiting");
      }
      await stoppedAnywhere(backups.slice(-3), "waiting");
    },
    2 * T,
  );

  it(
    "stopped once cleared, before the registry had it: the restore only says how many",
    async () => {
      await load("overlap");
      await reconcileAnchor();
      const before = JSON.stringify(await anchor.read(TENANT as never));
      const { confirm } = await repair({ left: true }, false);
      await repair({ left: true, confirm: confirm as string }, false);
      expect(await listed()).toEqual([]);
      expect(JSON.stringify(await anchor.read(TENANT as never))).toBe(before);
      await s.reset();
      await load("overlap");
      expect((await restore()).leftBlocks).toBe((LEFT["overlap"] as string[]).length);
    },
    T,
  );

  it(
    "a backup from after the clearing: nothing to do again",
    async () => {
      await load("overlap");
      await reconcileAnchor();
      const { confirm } = await repair({ left: true });
      await repair({ left: true, confirm: confirm as string });
      const r = await restore();
      expect(r.leftBlocks).toBe(0);
      expect(r.deletions.executed).toEqual([]);
    },
    T,
  );

  it(
    "never cleared: the restore only says how many",
    async () => {
      await load("overlap");
      await reconcileAnchor();
      await s.reset();
      await load("overlap");
      expect((await restore()).leftBlocks).toBe((LEFT["overlap"] as string[]).length);
      expect(await listed()).toEqual(LEFT["overlap"]);
    },
    T,
  );
});

describe("the hash of a cancelled deletion", () => {
  /** The sentence `said`, by its source. */
  const source = async (said: string): Promise<string> =>
    (
      await rows(
        "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
        [`%said ${said}%`],
      )
    )[0].id;
  const confirm = async (said: string): Promise<string> => {
    const { binding } = await previewDeletion(s.store, { sources: [await source(said)] } as never);
    const r: Any = await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_${said}`,
    } as never);
    return r.deletion.id;
  };
  const clear = async () => {
    const { confirm: c } = await repair({ left: true });
    return repair({ left: true, confirm: c as string });
  };
  const kept = async () => {
    const r = await logVerify(s.store, ctx());
    if (r.left_blocks === undefined || "failed" in r.left_blocks) throw new Error("not worked out");
    return r.left_blocks.kept;
  };
  const replays = async () => {
    await scratch.reset();
    expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
  };

  it(
    "cleared: a pending deletion on its row can be cancelled as before, and the row deleted from",
    async () => {
      await load("cancelled");
      await reconcileAnchor();
      const id = await confirm("three");
      const shown = async () => (await pending(s.store, ctx(), { id } as never)) as Any;
      const { age_days: _, ...before } = await shown();
      expect(await listed()).toEqual(LEFT["cancelled"]);
      await clear();
      expect(await listed()).toEqual([]);
      const { age_days: __, ...after } = await shown();
      expect(after).toEqual(before);
      expect(JSON.stringify(after)).not.toContain("uncancellable");
      await cancelDeletion(s.store, anchor, ctx(), { id, request: { content: "cancel" } } as never);
      const again = await confirm("one");
      await executeDeletion(s.store, anchor, { tenant: TENANT, id: again, now: now() } as never);
      // This version's own cancelled deletion is not listed.
      expect(await listed()).toEqual([]);
      expect(await kept()).toBeUndefined();
      await replays();
    },
    T,
  );

  it(
    "kept where it had opened an item on a row nothing was deleted from; cleared once something was",
    async () => {
      await load("item-opened");
      await reconcileAnchor();
      expect(await listed()).toEqual([]);
      const [at, ...more] = (await kept()) ?? [];
      expect(more).toEqual([]);
      expect(at).toMatchObject({ path: "summary", why: "row_deletable" });
      expect(await repair({ left: true })).toEqual({ wrong: [] });
      const id = await confirm("four");
      // Pending is not carried out: still kept.
      expect(await kept()).toEqual([at]);
      await executeDeletion(s.store, anchor, { tenant: TENANT, id, now: now() } as never);
      expect(await kept()).toBeUndefined();
      expect(await listed()).toEqual([`${at?.seq} summary`]);
      await clear();
      expect(await listed()).toEqual([]);
      await replays();
      // A backup of before all that: the row is deleted from first, then the hash is cleared again.
      for (let i = 0; i < 2; i++) {
        await s.reset();
        await load("item-opened");
        const r = await restoreTenant({
          store: s.store,
          anchor,
          tenant: TENANT as never,
          now: now() as never,
        });
        expect(r.leftBlocks).toBe(0);
        expect(await listed()).toEqual([]);
        expect(await kept()).toBeUndefined();
        await replays();
      }
    },
    T,
  );
});

/** The registry filled in from the log imported, as the tenant's opening does. */
async function reconcileAnchor(): Promise<void> {
  const { reconcileDeletionRegistry } = await import("@fluxvita/saveslot-kernel");
  await reconcileDeletionRegistry({ store: s.store, anchor, tenant: TENANT as never });
}
