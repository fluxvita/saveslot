// A log of release 0.6.1 in which a schema switch filled a constant `backfill` into a written table
// and another such draft waits (packages/test-backend/fixtures/filled-constant/<release>.json.gz:
// for each kind, the export the release wrote, what it was sent, and what it answered). The release
// said with both which tables' sources could no longer be deleted (`source_deletion_lost`): the
// item reads, and the draft and the confirmation sent again answer, as before without it; and
// those sources are deleted, the deletion cancelled or carried out. Fictional data.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  type AnchorStore,
  appendImportEvent,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  executeDeletion,
  importIntoStaging,
  pending,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
interface Sample {
  readonly log: readonly string[];
  readonly confirmed: { readonly params: Any; readonly result: Any };
  readonly open: { readonly params: Any; readonly result: Any; readonly shown: Any };
}
const T = 240_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const DIR = new URL("../../test-backend/fixtures/filled-constant/", import.meta.url);
const samples = readdirSync(DIR).flatMap((f) =>
  Object.entries(
    JSON.parse(gunzipSync(readFileSync(new URL(f, DIR))).toString("utf8")) as Record<
      string,
      Sample
    >,
  ).map(([kind, x]) => [f.replace(".json.gz", ""), kind, x] as const),
);

let s: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
const now = () =>
  new Date(Date.parse("2026-12-20T09:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-filled-old-anchor-"));
  s = await openReusable("saveslot-filled-old-");
  ra = await openReusable("saveslot-filled-old-ra-");
  rb = await openReusable("saveslot-filled-old-rb-");
}, T);
afterAll(async () => {
  for (const x of [s, ra, rb]) await x?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

/** `x` without `source_deletion_lost`, which it must have had. */
const without = (x: Any) => {
  expect(x.source_deletion_lost).toEqual(["budget"]);
  const { source_deletion_lost: _, ...rest } = x;
  return rest;
};
const same = () => replaysAsLive(s.store, ra, rb, { exportedAt: now() });
const owners = async () =>
  ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows.map(
    (r: Any) => r.values.owner ?? null,
  );

describe.each(samples)("a log of %s, kind %s", (_release, kind, x) => {
  beforeEach(async () => {
    minute = 0;
    await s.reset();
    const staged = await importIntoStaging({ staging: s.store, body: bodyOf([...x.log]) });
    await appendImportEvent(s.store, {
      user: USER as never,
      tenant: TENANT as never,
      manifest: staged.manifest,
      placeholders: staged.placeholders,
      now: now() as never,
    });
    anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  }, T);

  it(
    "the waiting draft reads, and what was sent is answered again, without the tables listed",
    async () => {
      const shown: Any = await pending(s.store, ctx(), { id: x.open.shown.id } as never);
      expect(shown.impact).toEqual(without(x.open.shown.impact));
      const draft: Any = await schemaDraft(s.store, ctx(), x.open.params);
      expect(draft.impact).toEqual(without(x.open.result.impact));
      expect(draft.item.id).toBe(x.open.result.item.id);
      const done: Any = await resolve(s.store, ctx(), x.confirmed.params);
      expect(done.schema).toEqual(without(x.confirmed.result.schema));
      await same();
      // And the draft is confirmed as any other.
      const r: Any = await resolve(s.store, ctx(), {
        id: shown.id,
        decision: "confirm",
        item_ver: shown.item_ver,
      } as never);
      expect(r.schema).toEqual({ switched: true, sv: 3 });
      await same();
    },
    T,
  );

  it.each(["executed", "cancelled"] as const)(
    "the source of a filled row is deleted, the deletion %s",
    async (how) => {
      const before = await owners();
      const [src] = (
        await s.store.read((tx) =>
          tx.query<{ id: string }>(
            `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE '%secretword%'`,
          ),
        )
      ).rows;
      const { binding } = await previewDeletion(s.store, { sources: [src?.id] } as never);
      const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: `dc_${++n}`,
      } as never);
      await same();
      if (how === "cancelled") {
        await cancelDeletion(s.store, anchor, ctx(), {
          id: d.deletion.id,
          request: { content: "cancel" },
        } as never);
        expect(await owners()).toEqual(before);
      } else {
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: d.deletion.id,
          now: new Date(Date.parse(d.deletion.expires_at) + 60_000).toISOString(),
        } as never);
        const left = await s.store.read((tx) =>
          tx.query(
            "SELECT seq, path FROM log_content WHERE body LIKE '%secretword%' OR body LIKE $1",
            [kind === "state" ? "%2026-03-02%" : '%"777"%'] as never,
          ),
        );
        expect(left.rows).toEqual([]);
      }
      await same();
    },
    T,
  );
});
