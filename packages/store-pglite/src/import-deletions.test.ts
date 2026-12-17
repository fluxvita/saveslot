// Importing an export whose log holds a deletion (02-architecture §8 «Format versions, export, import and restore»
// steps ③ and ⑥; 03-data-model/03-deletion «After deletion», 导入到空租户; 09-event-format §5.2
// `tenant.imported`). A source tenant confirms a privacy deletion; its export is imported into an
// empty tenant with the file anchor store.
//
// - The export that includes the pending content: the import completes, the deletion still pending
//   with its due time; the deleted content is not readable (K11) and `verifyLog` is clean; step ⑥
//   writes its registry entry as the source's confirmation wrote it, the next opening's
//   reconciliation has nothing to correct, and replaying the imported log from empty gives the same
//   state.
// - A file holding placeholders is refused at step ③ (`replay_failed` at the confirmation) until ③
//   can add the tombstones; the target stays empty. Which deletions are placeholders is judged by
//   the blocks (09 §5.2), not by the manifest: the default export (its confirmation holds its own
//   impact summary as a placeholder of itself, read through ①); a file whose first segment was
//   exported with the pending content before the confirmation and whose second, by default, after
//   it (its manifest says `included`); and a default export whose manifest was changed to
//   `included` (the manifest is under no checksum).
//
// - An export whose log holds a deletion carried out (its tombstone, the stretch it erased): the
//   import completes, the deletion executed in the log and not registered (step ⑥ registers the
//   pending ones only), the deleted content nowhere, and replaying the imported log from empty
//   gives the same cells.
//
// - A deletion withdrawn before the export: the cancellation is an ordinary event and nothing is
//   pending, so the default export holds no placeholder and imports; the deletion is cancelled in
//   the target as in the source, the lunch readable again.
//
// Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendImportEvent,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  ImportRejected,
  importIntoStaging,
  newImportId,
  previewDeletion,
  query,
  reconcileDeletionRegistry,
  reconcileLog,
  resolve,
  runImport,
  schemaDraft,
  type TenantStore,
  verifyLog,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const SOURCE = `tn_${"5".repeat(26)}`;
const TARGET = `tn_${"9".repeat(26)}`;
const USER = `u_${"6".repeat(26)}`;
const NOW = "2026-11-10T08:00:00.000Z";

const roots: string[] = [];
const stores: TenantStore[] = [];
const fresh = (name: string) => {
  const root = mkdtempSync(join(tmpdir(), `saveslot-import-deletions-${name}-`));
  roots.push(root);
  return root;
};
async function open(name: string): Promise<TenantStore> {
  const s = await testBackend().open(
    { kind: "pglite", dir: join(fresh(name), "tenant") },
    { create: true },
  );
  stores.push(s);
  return s;
}
const anchorStore = (): AnchorStore => openFileAnchorStore(join(fresh("anchor"), "anchor.json"));

const ctx = (tenant: string) =>
  createOpsContext({
    tenant,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: NOW,
    confirmation: null,
  });

let source: TenantStore;
let sourceAnchor: AnchorStore;
/** The source exported with the pending content before its deletion was confirmed: `upto` 12. */
let beforeConfirmation: string[];

beforeAll(async () => {
  source = await open("source");
  sourceAnchor = anchorStore();
  await createTenant(source, ctx(SOURCE));
  await schemaDraft(source, ctx(SOURCE), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "lunches",
          kind: "base",
          description: "one row per lunch",
          time: { type: "none" },
          fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
        },
      ],
    },
  });
  for (const text of ["lunch was 45", "lunch was 30"]) {
    await write(source, ctx(SOURCE), {
      sv: 1,
      evidence: [{ kind: "user_message", text }],
      ops: [{ table: "lunches", intent: "insert", set: { amount: text } }],
    });
  }
  const said = await source.read(
    async (tx) =>
      (
        await tx.query<{ source_id: string }>(
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE '%lunch was 45%'`,
        )
      ).rows[0]?.source_id as string,
  );
  beforeConfirmation = await exportOf(true);
  const { binding } = await previewDeletion(source, { sources: [said] });
  await confirmDeletion(source, sourceAnchor, ctx(SOURCE), { binding, handle: "dc_lunch" });
}, T);

afterAll(async () => {
  await Promise.allSettled(stores.map((s) => s.close()));
  for (const root of roots) rmSync(root, { recursive: true, force: true });
}, T);

async function exportOf(includePendingDeletion: boolean, afterSeq?: number): Promise<string[]> {
  const lines: string[] = [];
  await source.read((tx) =>
    writeExport(
      tx,
      { exportedAt: "2026-11-10T09:00:00.000Z" as never, includePendingDeletion, afterSeq },
      async (l) => {
        lines.push(l.replace(/\n$/, ""));
      },
    ),
  );
  return lines;
}

/** An empty target: its genesis, an anchor store of its own serving it, the directory's pointer. */
async function target() {
  const store = await open("target");
  await createTenant(store, ctx(TARGET));
  const anchor = anchorStore();
  await anchor.advanceHighWater(TARGET as never, 1);
  return { dir: { current: store }, anchor };
}

const deletionsOf = (store: TenantStore) =>
  store.read(
    async (tx) =>
      (
        await tx.query<{ id: string; state: string; due_at: string; confirmed_seq: unknown }>(
          "SELECT id, state, due_at, confirmed_seq FROM deletions ORDER BY id",
        )
      ).rows,
  );

describe("an export holding a pending deletion, imported into an empty tenant", () => {
  it(
    "including the pending content: the deletion stays pending, its registry entry rebuilt at ⑥, replay from empty gives the same state",
    async () => {
      const t = await target();
      const staging = await open("staging");
      const staged = await importIntoStaging({ staging, body: bodyOf(await exportOf(true), 999) });
      expect(staged.placeholders).toEqual([]);
      const ev = await appendImportEvent(staging, {
        user: USER as never,
        tenant: TARGET as never,
        manifest: staged.manifest,
        placeholders: staged.placeholders,
        now: "2026-11-10T10:00:00.000Z" as never,
      });
      const r = await runImport({
        target: t.dir.current,
        anchor: t.anchor,
        tenant: TARGET as never,
        importId: newImportId(),
        staging,
        importSeq: ev.seq,
        importedUpto: ev.importedUpto,
        swap: async () => {
          t.dir.current = staging;
          return staging;
        },
      });
      expect(r).toMatchObject({ finished: true, highWater: ev.seq, restoreCount: 1 });

      // The log has the deletion pending, with the source's due time and confirmation.
      const logged = await deletionsOf(t.dir.current);
      expect(logged).toEqual(await deletionsOf(source));
      expect(logged.map((d) => d.state)).toEqual(["pending"]);

      // K11: the deleted lunch is not readable, the other is; the imported log verifies clean.
      const read = await query(t.dir.current, ctx(TARGET), { table: "lunches" });
      expect(read.rows.map((x) => x.values["amount"])).toEqual(["lunch was 30"]);
      expect(await t.dir.current.read((tx) => verifyLog(tx))).toMatchObject({
        events: ev.seq,
        chain: { intact: true },
        checksum_mismatch: [],
        index_mismatch: [],
      });

      // ⑥ wrote its entry as the source's confirmation did: same ID, kind, due time, confirmation
      // seq, sources and positions; nothing else in the anchor.
      const a = await t.anchor.read(TARGET as never);
      expect(a.importInProgress).toBeUndefined();
      expect(a.deletions).toEqual((await sourceAnchor.read(SOURCE as never)).deletions);
      expect(a.deletions.map((e) => e.state)).toEqual(["pending"]);

      // The next opening's reconciliation agrees: nothing to correct.
      expect(
        await reconcileDeletionRegistry({
          store: t.dir.current,
          anchor: t.anchor,
          tenant: TARGET as never,
        }),
      ).toMatchObject({ kind: "agrees", corrected: [] });

      // Replaying the imported log from empty gives the state the import left.
      const scratch = await open("scratch");
      const compared = await reconcileLog({ live: t.dir.current, scratch });
      expect(compared.mismatches).toEqual([]);
      expect(compared.compared_to).toBe(ev.seq);
    },
    T,
  );

  /**
   * `file` imported: at ③ the import's event, then a tombstone for the deletion its placeholders
   * stand for (`deletion.executed`, trigger `import`, reason `import_placeholder`; 09-event-format
   * §5.2, 03-deletion «After deletion»), as the source's deletion carried out when due would leave it.
   */
  async function importedWithTombstone(file: string[]) {
    const t = await target();
    const staging = await open("staging");
    const staged = await importIntoStaging({ staging, body: bodyOf(file, 999) });
    const [confirmed] = await deletionsOf(staging);
    const at = Number(confirmed?.confirmed_seq);
    expect(staged.placeholders).toEqual([at]);
    const ev = await appendImportEvent(staging, {
      user: USER as never,
      tenant: TARGET as never,
      manifest: staged.manifest,
      placeholders: staged.placeholders,
      now: "2026-11-10T10:00:00.000Z" as never,
    });
    // Right after the import's event, one tombstone: the source's positions, by `system`.
    const after = await staging.read(async (tx) =>
      (
        await tx.query<{ seq: unknown; header: string }>(
          "SELECT seq, header FROM log_events WHERE seq > $1 ORDER BY seq",
          [ev.seq],
        )
      ).rows.map((x) => ({ seq: Number(x.seq), ...JSON.parse(x.header) })),
    );
    expect(after).toMatchObject([
      { seq: ev.seq + 1, type: "deletion.executed", trigger: "import", actor: "system" },
    ]);
    const blocks = await staging.read(async (tx) =>
      Object.fromEntries(
        (
          await tx.query<{ path: string; body: string }>(
            "SELECT path, body FROM log_content WHERE seq = $1",
            [ev.seq + 1],
          )
        ).rows.map((x) => [x.path, JSON.parse(x.body)]),
      ),
    );
    const listed = await source.read(
      async (tx) =>
        (
          await tx.query<{ body: string }>(
            "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
            [at],
          )
        ).rows[0]?.body,
    );
    expect(blocks).toEqual({
      target: { deletion: confirmed?.id, reason: "import_placeholder" },
      positions: JSON.parse(listed as string),
    });
    const r = await runImport({
      target: t.dir.current,
      anchor: t.anchor,
      tenant: TARGET as never,
      importId: newImportId(),
      staging,
      importSeq: ev.seq,
      importedUpto: ev.importedUpto,
      swap: async () => {
        t.dir.current = staging;
        return staging;
      },
    });
    expect(r).toMatchObject({ finished: true, highWater: ev.seq + 1, restoreCount: 1 });
    // Carried out there: not pending, so it cannot be cancelled; no placeholder left behind, each
    // block it held back an ordinary removed one (02-architecture §8 `placeholder_of`).
    expect((await deletionsOf(t.dir.current)).map((d) => [d.id, d.state])).toEqual([
      [confirmed?.id, "executed"],
    ]);
    const marks = await t.dir.current.read(async (tx) => ({
      placeholders: Number(
        (
          await tx.query<{ n: unknown }>(
            "SELECT count(*) AS n FROM log_content WHERE placeholder_of IS NOT NULL",
          )
        ).rows[0]?.n,
      ),
      removed: (
        await tx.query<{ seq: unknown; path: string }>(
          "SELECT seq, path FROM log_content WHERE removed_by = $1 ORDER BY seq, path",
          [ev.seq + 1],
        )
      ).rows.map((x) => ({ seq: Number(x.seq), path: x.path })),
    }));
    expect(marks.placeholders).toBe(0);
    expect(marks.removed.length).toBeGreaterThan(0);
    const cancel = await resolve(
      t.dir.current,
      ctx(TARGET),
      { id: confirmed?.id, decision: "cancel" } as never,
      { anchor: t.anchor },
    ).catch((e: unknown) => e);
    expect(cancel).toBeInstanceOf(Error);
    // K11: the deleted lunch is not readable, the other is; the log verifies clean.
    const read = await query(t.dir.current, ctx(TARGET), { table: "lunches" });
    expect(read.rows.map((x) => x.values["amount"])).toEqual(["lunch was 30"]);
    expect(await t.dir.current.read((tx) => verifyLog(tx))).toMatchObject({
      events: ev.seq + 1,
      chain: { intact: true },
      checksum_mismatch: [],
      index_mismatch: [],
    });
    // ⑥ registers the deletions still pending: none. The next opening's reconciliation adds this
    // one as executed, as the log has it; then it agrees.
    expect((await t.anchor.read(TARGET as never)).deletions).toEqual([]);
    const reconcile = () =>
      reconcileDeletionRegistry({
        store: t.dir.current,
        anchor: t.anchor,
        tenant: TARGET as never,
      });
    await reconcile();
    expect(
      (await t.anchor.read(TARGET as never)).deletions.map((e) => [e.deletion, e.state]),
    ).toEqual([[confirmed?.id, "executed"]]);
    expect(await reconcile()).toMatchObject({ kind: "agrees", corrected: [] });
    // Replaying the imported log from empty gives the state the import left.
    const scratch = await open("scratch");
    const compared = await reconcileLog({ live: t.dir.current, scratch });
    expect(compared.mismatches).toEqual([]);
    expect(compared.compared_to).toBe(ev.seq + 1);
  }

  it(
    "as placeholders (the default): imports, the deletion carried out by a tombstone the import adds",
    async () => {
      const file = await exportOf(false);
      expect(JSON.parse(file[0] as string)).toMatchObject({ pending_deletions: "placeholder" });
      await importedWithTombstone(file);
    },
    T,
  );

  it(
    "a first segment with the pending content from before the confirmation, a default second after it: a tombstone added by its blocks, though the manifest says included",
    async () => {
      const upto = Number(JSON.parse(beforeConfirmation[0] as string).upto);
      expect(upto).toBe(12);
      const second = await exportOf(false, upto);
      expect(JSON.parse(beforeConfirmation[0] as string)).toMatchObject({
        pending_deletions: "included",
      });
      expect(JSON.parse(second[0] as string)).toMatchObject({
        pending_deletions: "placeholder",
        after: upto,
      });
      await importedWithTombstone([...beforeConfirmation, ...second]);
    },
    T,
  );

  it(
    "a default export whose manifest was changed to included: a tombstone added by its blocks",
    async () => {
      const file = await exportOf(false);
      const tampered = (file[0] as string).replace(
        '"pending_deletions":"placeholder"',
        '"pending_deletions":"included"',
      );
      expect(tampered).not.toBe(file[0]);
      await importedWithTombstone([tampered, ...file.slice(1)]);
    },
    T,
  );
});

describe("an export holding a deletion carried out, imported into an empty tenant", () => {
  it(
    "imports; the deletion executed in the log, not registered, its content nowhere, replay from empty gives the same cells",
    async () => {
      // A source of its own: a lunch, its amount corrected, the correction's words deleted and
      // the deletion carried out (its tombstone and the row's erased stretch in the log).
      const src = await open("executed-source");
      const srcAnchor = anchorStore();
      await createTenant(src, ctx(SOURCE));
      await schemaDraft(src, ctx(SOURCE), {
        document: {
          slot: "home",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "lunches",
              kind: "base",
              description: "one row per lunch",
              time: { type: "none" },
              fields: [
                { name: "amount", type: "text", required: true, description: "what it cost" },
              ],
            },
          ],
        },
      });
      const first = (await write(src, ctx(SOURCE), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "lunch was 45" }],
        ops: [{ table: "lunches", intent: "insert", set: { amount: "45" } }],
      })) as unknown as { ops: { target: { row: string } }[] };
      const row = first.ops[0]?.target.row as string;
      await write(src, ctx(SOURCE), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "no, it was 99x17" }],
        ops: [{ table: "lunches", intent: "correct", row, set: { amount: "99x17" } }],
      });
      const said = await src.read(
        async (tx) =>
          (
            await tx.query<{ source_id: string }>(
              `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
               WHERE c.path = 'text' AND c.body LIKE '%99x17%'`,
            )
          ).rows[0]?.source_id as string,
      );
      const { binding } = await previewDeletion(src, { sources: [said] });
      const receipt = (await confirmDeletion(src, srcAnchor, ctx(SOURCE), {
        binding,
        handle: "dc_executed",
      })) as { deletion: { id: string } };
      await executeDeletion(src, srcAnchor, {
        tenant: SOURCE as never,
        id: receipt.deletion.id,
        now: "2026-11-12T08:00:00.000Z",
      });
      const stretchesOf = (store: TenantStore) =>
        store.read(async (tx) =>
          (
            await tx.query<{ row_id: string; rec_from: unknown; rec_to: unknown }>(
              "SELECT row_id, rec_from, rec_to FROM erased_stretches ORDER BY 1, 3",
            )
          ).rows.map((x) => [x.row_id, Number(x.rec_from), Number(x.rec_to)]),
        );
      expect(await stretchesOf(src)).toHaveLength(1);
      const file: string[] = [];
      await src.read((tx) =>
        writeExport(
          tx,
          { exportedAt: "2026-11-12T09:00:00.000Z" as never, includePendingDeletion: false },
          async (l) => {
            file.push(l.replace(/\n$/, ""));
          },
        ),
      );
      // The deleted value is one no checksum (lower-case hex) and no ID (digits and upper-case
      // letters) can hold by chance: with digits only, a checksum of the export holds it now and then.
      expect(file.join("\n")).not.toContain("99x17");

      const t = await target();
      const staging = await open("staging");
      const staged = await importIntoStaging({ staging, body: bodyOf(file, 999) });
      expect(staged.placeholders).toEqual([]);
      const ev = await appendImportEvent(staging, {
        user: USER as never,
        tenant: TARGET as never,
        manifest: staged.manifest,
        placeholders: staged.placeholders,
        now: "2026-11-12T10:00:00.000Z" as never,
      });
      const r = await runImport({
        target: t.dir.current,
        anchor: t.anchor,
        tenant: TARGET as never,
        importId: newImportId(),
        staging,
        importSeq: ev.seq,
        importedUpto: ev.importedUpto,
        swap: async () => {
          t.dir.current = staging;
          return staging;
        },
      });
      expect(r).toMatchObject({ finished: true, highWater: ev.seq });

      // The deletion executed in the log; step ⑥ registers only the deletions the log still has
      // pending (02-architecture §8 «Format versions, export, import and restore», ⑥), so none. The stretch as the
      // source has it.
      const logged = await deletionsOf(t.dir.current);
      expect(logged).toEqual(await deletionsOf(src));
      expect(logged.map((d) => d.state)).toEqual(["executed"]);
      expect((await t.anchor.read(TARGET as never)).deletions).toEqual([]);
      expect(await stretchesOf(t.dir.current)).toEqual(await stretchesOf(src));
      const read = await query(t.dir.current, ctx(TARGET), { table: "lunches" });
      expect(read.rows.map((x) => x.values["amount"])).toEqual(["45"]);
      // K11: the deleted value is in no table of the target.
      const all = await t.dir.current.read(async (tx) => {
        const names = (
          await tx.query<{ t: string }>(
            "SELECT tablename AS t FROM pg_tables WHERE schemaname = current_schema()",
          )
        ).rows.map((x) => x.t);
        const out: string[] = [];
        for (const n of names) {
          const rows = await tx.query<{ j: string }>(`SELECT to_jsonb(x)::text AS j FROM "${n}" x`);
          out.push(...rows.rows.map((x) => x.j));
        }
        return out.join("\n");
      });
      expect(all).not.toContain("99x17");

      // Replaying the imported log from empty gives the cells the import left.
      const scratch = await open("scratch");
      const compared = await reconcileLog({ live: t.dir.current, scratch });
      expect(compared.mismatches).toEqual([]);
      expect(compared.compared_to).toBe(ev.seq);
    },
    T,
  );
});

describe("an export taken after a deletion was withdrawn, imported into an empty tenant", () => {
  it(
    "by default: no placeholder, the import completes, the deletion cancelled there as in the source, replay from empty the same",
    async () => {
      const src = await open("withdrawn-source");
      const srcAnchor = anchorStore();
      await createTenant(src, ctx(SOURCE));
      await schemaDraft(src, ctx(SOURCE), {
        document: {
          slot: "home",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "lunches",
              kind: "base",
              description: "one row per lunch",
              time: { type: "none" },
              fields: [
                { name: "amount", type: "text", required: true, description: "what it cost" },
              ],
            },
          ],
        },
      });
      await write(src, ctx(SOURCE), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "lunch was 45" }],
        ops: [{ table: "lunches", intent: "insert", set: { amount: "lunch was 45" } }],
      });
      const said = await src.read(
        async (tx) =>
          (await tx.query<{ source_id: string }>("SELECT source_id FROM sources")).rows[0]
            ?.source_id as string,
      );
      const { binding } = await previewDeletion(src, { sources: [said] });
      const confirmed = await confirmDeletion(src, srcAnchor, ctx(SOURCE), {
        binding,
        handle: "dc_lunch",
      });
      await resolve(src, ctx(SOURCE), { id: confirmed.deletion.id, decision: "cancel" } as never, {
        anchor: srcAnchor,
      });
      expect((await deletionsOf(src)).map((d) => d.state)).toEqual(["cancelled"]);
      const file: string[] = [];
      await src.read((tx) =>
        writeExport(
          tx,
          { exportedAt: "2026-11-10T09:00:00.000Z" as never, includePendingDeletion: false },
          async (l) => {
            file.push(l.replace(/\n$/, ""));
          },
        ),
      );

      const t = await target();
      const staging = await open("withdrawn-staging");
      const staged = await importIntoStaging({ staging, body: bodyOf(file, 999) });
      expect(staged.placeholders).toEqual([]);
      const ev = await appendImportEvent(staging, {
        user: USER as never,
        tenant: TARGET as never,
        manifest: staged.manifest,
        placeholders: staged.placeholders,
        now: "2026-11-10T10:00:00.000Z" as never,
      });
      const r = await runImport({
        target: t.dir.current,
        anchor: t.anchor,
        tenant: TARGET as never,
        importId: newImportId(),
        staging,
        importSeq: ev.seq,
        importedUpto: ev.importedUpto,
        swap: async () => {
          t.dir.current = staging;
          return staging;
        },
      });
      expect(r).toMatchObject({ finished: true, highWater: ev.seq });
      // Cancelled there as in the source; the lunch readable again.
      expect(await deletionsOf(t.dir.current)).toEqual(await deletionsOf(src));
      const read = await query(t.dir.current, ctx(TARGET), { table: "lunches" });
      expect(read.rows.map((x) => x.values["amount"])).toEqual(["lunch was 45"]);
      // ⑥ writes the entries of the deletions the log still has pending (02 §8, its table): none
      // here. The next opening's reconciliation adds the cancelled one, as the source's registry
      // has it; then it agrees.
      const reconcile = () =>
        reconcileDeletionRegistry({
          store: t.dir.current,
          anchor: t.anchor,
          tenant: TARGET as never,
        });
      expect((await t.anchor.read(TARGET as never)).deletions).toEqual([]);
      expect(await reconcile()).toMatchObject({
        corrected: [{ deletion: confirmed.deletion.id, step: { kind: "add", state: "cancelled" } }],
      });
      expect(
        (await t.anchor.read(TARGET as never)).deletions.map((e) => [e.deletion, e.state]),
      ).toEqual(
        (await srcAnchor.read(SOURCE as never)).deletions.map((e) => [e.deletion, e.state]),
      );
      expect(await reconcile()).toMatchObject({ kind: "agrees", corrected: [] });
      const scratch = await open("withdrawn-scratch");
      expect((await reconcileLog({ live: t.dir.current, scratch })).mismatches).toEqual([]);
    },
    T,
  );
});

describe("an export resumed after its deletion was carried out or withdrawn (09-event-format §5.2)", () => {
  /** A source of its own: a lunch, its words' deletion confirmed; a default export in the grace period. */
  async function inGrace(name: string) {
    const src = await open(`${name}-source`);
    const srcAnchor = anchorStore();
    await createTenant(src, ctx(SOURCE));
    await schemaDraft(src, ctx(SOURCE), {
      document: {
        slot: "home",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "lunches",
            kind: "base",
            description: "one row per lunch",
            time: { type: "none" },
            fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
          },
        ],
      },
    });
    await write(src, ctx(SOURCE), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "lunch was 45" }],
      ops: [{ table: "lunches", intent: "insert", set: { amount: "lunch was 45" } }],
    });
    const said = await src.read(
      async (tx) =>
        (await tx.query<{ source_id: string }>("SELECT source_id FROM sources")).rows[0]
          ?.source_id as string,
    );
    const { binding } = await previewDeletion(src, { sources: [said] });
    const confirmed = await confirmDeletion(src, srcAnchor, ctx(SOURCE), {
      binding,
      handle: `dc_${name}`,
    });
    const exportFrom = async (afterSeq?: number) => {
      const lines: string[] = [];
      await src.read((tx) =>
        writeExport(
          tx,
          {
            exportedAt: "2026-11-10T09:00:00.000Z" as never,
            includePendingDeletion: false,
            afterSeq,
          },
          async (l) => {
            lines.push(l.replace(/\n$/, ""));
          },
        ),
      );
      return lines;
    };
    const first = await exportFrom();
    expect(JSON.parse(first[0] as string)).toMatchObject({ pending_deletions: "placeholder" });
    return { src, srcAnchor, id: confirmed.deletion.id, first, exportFrom };
  }

  it(
    "carried out before the second segment: its tombstone in the file, none added; imports",
    async () => {
      const g = await inGrace("carried");
      await executeDeletion(g.src, g.srcAnchor, {
        tenant: SOURCE as never,
        id: g.id,
        now: "2026-11-12T08:00:00.000Z",
      });
      const upto = Number(JSON.parse(g.first[0] as string).upto);
      const file = [...g.first, ...(await g.exportFrom(upto))];
      const t = await target();
      const staging = await open("carried-staging");
      const staged = await importIntoStaging({ staging, body: bodyOf(file, 999) });
      expect(staged.placeholders).toEqual([]);
      const ev = await appendImportEvent(staging, {
        user: USER as never,
        tenant: TARGET as never,
        manifest: staged.manifest,
        placeholders: staged.placeholders,
        now: "2026-11-12T10:00:00.000Z" as never,
      });
      const r = await runImport({
        target: t.dir.current,
        anchor: t.anchor,
        tenant: TARGET as never,
        importId: newImportId(),
        staging,
        importSeq: ev.seq,
        importedUpto: ev.importedUpto,
        swap: async () => {
          t.dir.current = staging;
          return staging;
        },
      });
      expect(r).toMatchObject({ finished: true, highWater: ev.seq });
      // One tombstone in the log, the file's: the deletion has no second one.
      const tombstones = await t.dir.current.read(
        async (tx) =>
          (
            await tx.query<{ n: unknown }>(
              "SELECT count(*) AS n FROM log_events WHERE type = 'deletion.executed'",
            )
          ).rows[0]?.n,
      );
      expect(Number(tombstones)).toBe(1);
      expect(await deletionsOf(t.dir.current)).toEqual(await deletionsOf(g.src));
      const read = await query(t.dir.current, ctx(TARGET), { table: "lunches" });
      expect(read.rows).toEqual([]);
      const scratch = await open("carried-scratch");
      expect((await reconcileLog({ live: t.dir.current, scratch })).mismatches).toEqual([]);
    },
    T,
  );

  it(
    "withdrawn before the second segment: refused (replay_failed, pending_deletion_placeholder) at its confirmation, its content never coming",
    async () => {
      const g = await inGrace("withdrawn-later");
      await resolve(g.src, ctx(SOURCE), { id: g.id, decision: "cancel" } as never, {
        anchor: g.srcAnchor,
      });
      const upto = Number(JSON.parse(g.first[0] as string).upto);
      const file = [...g.first, ...(await g.exportFrom(upto))];
      const at = Number((await deletionsOf(g.src))[0]?.confirmed_seq);
      const staging = await open("withdrawn-later-staging");
      const refused = await importIntoStaging({ staging, body: bodyOf(file, 999) }).catch(
        (e: unknown) => e,
      );
      expect(refused).toBeInstanceOf(ImportRejected);
      expect(refused).toMatchObject({
        reason: "replay_failed",
        seq: at,
        kind: "pending_deletion_placeholder",
      });
    },
    T,
  );
});
