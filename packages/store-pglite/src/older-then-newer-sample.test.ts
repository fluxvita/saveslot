// Restores of two backups 0.7.2 wrote, one from before a deletion and one from after it was carried
// out, in either order and each twice (03-deletion «Other rules at restore»). That deletion left a block
// it had to clear; confirmed again on the older backup it lists it, and the register with it, which
// the newer backup's log then does not agree with. Samples: older-then-newer-sample-make.test.ts.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  importIntoStaging,
  leftInTenant,
  type ReadTx,
  reconcileDeletionRegistry,
  reconcileLog,
  restoreTenant,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 180_000;
const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/older-then-newer/v0.7.2");
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let s: ReusableStore;
let scratch: ReusableStore;
let root: string;
let anchor: ReturnType<typeof openFileAnchorStore>;
let minute = 0;
let anchors = 0;
beforeAll(async () => {
  s = await openReusable("saveslot-older-newer-");
  scratch = await openReusable("saveslot-older-newer-scratch-");
  root = mkdtempSync(join(tmpdir(), "saveslot-older-newer-anchor-"));
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(root, { recursive: true, force: true });
}, T);
beforeEach(() => {
  anchor = openFileAnchorStore(join(root, `${++anchors}.json`));
});

const now = () =>
  new Date(Date.parse("2027-06-01T08:00:00.000Z") + ++minute * 60_000).toISOString();
const rows = async (sql: string, params: readonly unknown[] = []): Promise<Any[]> =>
  (await s.store.read((tx: ReadTx) => tx.query(sql, params as never))).rows as Any[];

async function load(name: string): Promise<void> {
  await s.reset();
  const lines = gunzipSync(readFileSync(join(SAMPLES, `${name}.ndjson.gz`)))
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");
  const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(lines) });
  await appendImportEvent(s.store, {
    user: USER as never,
    tenant: TENANT as never,
    manifest,
    now: now() as never,
  });
}

/** The register as the tenant has it once the deletion was carried out. */
async function registered(name: string): Promise<void> {
  await load(`${name}-after`);
  await reconcileDeletionRegistry({ store: s.store, anchor, tenant: TENANT as never });
}

/** Restores what the store holds: what it says is left, by kind. */
async function restore(): Promise<Any> {
  const { deletions } = await restoreTenant({
    store: s.store,
    anchor,
    tenant: TENANT as never,
    now: now() as never,
  });
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
  return deletions.left;
}

/** The events whose block `path` is still there. */
const there = async (path: string): Promise<number[]> =>
  (
    await rows(
      "SELECT seq::int AS seq FROM log_content WHERE path = $1 AND body IS NOT NULL ORDER BY seq",
      [path],
    )
  ).map((x) => x.seq);

const last = async () => (await anchor.read(TENANT as never)).deletions.at(-1) as Any;

/** What a restore says with one block of a path left. */
const ONE: Readonly<Record<string, object>> = {
  key: { groupKeys: 1, decisions: 0 },
  confirmation: { groupKeys: 0, decisions: 1 },
};

/** Has the register list `at` with the last deletion, as one confirmed again with it in the list. */
async function alsoListed(at: { seq: number; path: string }): Promise<void> {
  const entry = await last();
  const [e] = await rows(
    "SELECT encode(header_hash, 'hex') AS hash FROM log_events WHERE seq = $1",
    [at.seq],
  );
  await anchor.putDeletion(TENANT as never, {
    ...entry,
    places: [...entry.places, { seq: at.seq, hash: e.hash, paths: [at.path] }].sort(
      (a: Any, b: Any) => a.seq - b.seq,
    ),
  });
}

describe("two rows of a group, deleted one after the other", () => {
  it(
    "each backup twice, and each two in turn",
    async () => {
      const points = ["first", "before", "between", "after"];
      const refused: string[] = [];
      for (const a of points)
        for (const b of points) {
          anchor = openFileAnchorStore(join(root, `${++anchors}.json`));
          await registered("group");
          for (const at of [a, b]) {
            await load(`group-${at}`);
            const left = await restore().catch((e: Error) => {
              refused.push(`${a}, ${b}: ${at}: ${e.message}`);
            });
            expect(left).toBeUndefined();
          }
          if (refused.length === 0)
            expect(await rows("SELECT seq FROM log_content WHERE body LIKE '%marmalade%'")).toEqual(
              [],
            );
        }
      expect(refused).toEqual([]);
    },
    T,
  );
});

describe.each(["key", "confirmation"])("a %s the deletion left", (path) => {
  /** What is left in the log, as `<seq> <path>`. */
  const left = async () => (await leftInTenant(s.store)).map((b) => `${b.seq} ${b.path}`);

  it(
    "the older first, then the newer, each twice",
    async () => {
      await registered(path);
      const was = await left();
      expect(was).toEqual([expect.stringMatching(new RegExp(` ${path}$`))]);
      for (let turn = 0; turn < 2; turn++) {
        await load(`${path}-before`);
        expect(await restore()).toBeUndefined();
        expect(await left()).toEqual([]);
        await load(`${path}-after`);
        // Left there, and said so.
        expect(await restore()).toEqual(ONE[path]);
        expect(await left()).toEqual(was);
      }
    },
    T,
  );

  it(
    "the newer first, then the older, each twice",
    async () => {
      await registered(path);
      for (const at of ["after", "after", "before", "before", "after"]) {
        await load(`${path}-${at}`);
        await restore();
        expect(await left()).toHaveLength(at === "after" ? 1 : 0);
      }
    },
    T,
  );
});

describe.each(["key", "confirmation"])("a %s only the register lists", (path) => {
  it(
    "is let through, and said",
    async () => {
      await registered(path);
      const [seq] = await there(path);
      await alsoListed({ seq: seq as number, path });
      for (let turn = 0; turn < 2; turn++) {
        await load(`${path}-after`);
        expect(await restore()).toEqual(ONE[path]);
        expect(await there(path)).toContain(seq);
      }
    },
    T,
  );

  it(
    "what its own confirmation lists is not let through",
    async () => {
      await registered(path);
      await load(`${path}-before`);
      await restore();
      // Made again by this version, which lists it: the block back in the log is a contradiction.
      const own = (await last()).positions.find((p: Any) => p.path === path);
      await s.store.write((tx) =>
        tx.query(
          "UPDATE log_content SET body = '\"back\"', checksum = sha256('x'), removed_by = NULL WHERE seq = $1 AND path = $2",
          [own.seq, path],
        ),
      );
      await expect(restore()).rejects.toMatchObject({ code: "positions_not_cleared" });
    },
    T,
  );

  it(
    "content of another kind that only the register lists is not let through",
    async () => {
      await registered(path);
      // Any block still there that is of neither kind.
      const [other] = await rows(
        `SELECT c.seq::int AS seq, c.path FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.type = 'source.recorded' AND c.body IS NOT NULL ORDER BY c.seq LIMIT 1`,
      );
      await alsoListed(other);
      await load(`${path}-after`);
      await expect(restore()).rejects.toMatchObject({ code: "positions_not_cleared" });
    },
    T,
  );
});
