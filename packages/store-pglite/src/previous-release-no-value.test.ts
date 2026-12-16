// A local store the previous release wrote, holding a deletion it confirmed that restates an item
// as having no value, opened by this build (02-architecture §8, the step from format 5 to 6): the
// previous release wrote that item's source rows from the `sources` block it was written with;
// the step writes them as this build's `apply` does (with no value sources), and the store is then
// the same as a replay of its log from an empty storage (K12).
//
// The previous release is the published package, installed outside the repository; its directory
// (the one holding its node_modules) is SAVESLOT_TEST_PREVIOUS, and its version
// SAVESLOT_TEST_PREVIOUS_VERSION. Its kernel and backend run in a Node process of their own; this
// build runs in the test's process. Without the directory the file is skipped, and says so; with
// SAVESLOT_TEST_PREVIOUS_REQUIRED=1 its absence is an error. Fictional names.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { reconcileLog, STORAGE_FORMAT_VERSION } from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const T = 180_000;

/** The previous release's install directory, or undefined when the file is skipped (said on stderr). */
function previousRelease(): string | undefined {
  const dir = process.env["SAVESLOT_TEST_PREVIOUS"];
  if (dir !== undefined && dir !== "") return dir;
  if (process.env["SAVESLOT_TEST_PREVIOUS_REQUIRED"] === "1") {
    throw new Error(
      "SAVESLOT_TEST_PREVIOUS_REQUIRED=1, but SAVESLOT_TEST_PREVIOUS names no install",
    );
  }
  process.stderr.write(
    "skipped: the previous release's store with a deletion restating an item as having no value (SAVESLOT_TEST_PREVIOUS names no install of it)\n",
  );
  return undefined;
}
const previous = previousRelease();

/**
 * The previous release making a local store in `DIR`: a slot with a timeless table; an insert, a
 * correction and an undo of the correction (a write-back carrying the insert's value); the
 * insert's words deleted and the deletion confirmed, which restates the write-back as having no
 * value. Writes the row, the deletion's seq and the storage format.
 */
const MAKE = `
import { join } from "node:path";
const [kernel, anchorFile, store] = await Promise.all([
  import(process.env.KERNEL),
  import(process.env.ANCHOR),
  import(process.env.PGLITE),
]);
const TENANT = "tn_" + "6".repeat(26);
let minute = 0;
const ctx = () =>
  kernel.createOpsContext({
    tenant: TENANT,
    actor: "u_" + "1".repeat(26),
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600000,
    idempotency_key_window: 86400000,
    now: "2026-11-10T08:" + String(++minute % 60).padStart(2, "0") + ":00.000Z",
    confirmation: null,
  });
const s = await new store.PgliteBackend().open({ kind: "pglite", dir: process.env.DIR }, { create: true });
const anchor = anchorFile.openFileAnchorStore(join(process.env.DIR, "..", "anchor.json"));
let out;
try {
  await kernel.createTenant(s, ctx());
  await kernel.schemaDraft(s, ctx(), {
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
            { name: "place", type: "text", description: "where" },
          ],
        },
      ],
    },
  });
  let k = 0;
  const say = (ops, text) =>
    kernel.write(s, ctx(), {
      sv: 1,
      idempotency_key: "k-" + ++k,
      evidence: [{ kind: "user_message", text }],
      ops,
    });
  const a = await say([{ intent: "insert", table: "lunches", set: { amount: "10" } }], "U0");
  const row = a.ops[0].target.row;
  const c = await say([{ intent: "correct", table: "lunches", row, set: { amount: "35" } }], "U1");
  const q = await kernel.query(s, ctx(), { table: "lunches", include_revoked: true });
  const ver = q.rows.find((x) => JSON.stringify(x).includes(row)).ver;
  await say([{ table: "lunches", row, ver, revert: { undo: c.seq } }], "U2 undo");
  const src = await s.read((tx) =>
    tx.query("SELECT s.source_id FROM sources s JOIN content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE '%\\"U0\\"%'"),
  );
  const { binding } = await kernel.previewDeletion(s, { sources: [src.rows[0].source_id] });
  const d = await kernel.confirmDeletion(s, anchor, ctx(), { binding, handle: "dc_1" });
  const format = await s.read((tx) => tx.query("SELECT value FROM meta WHERE key = 'storage_format'"));
  out = { row, deletion: d.seq, format: format.rows[0]?.value };
} catch (e) {
  out = { failed: { name: e.name, code: e.code, message: e.message } };
}
await s.close();
process.stdout.write(JSON.stringify(out));
`;

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);

/** Runs `file` (a module) with the previous release's libraries named in its environment: its JSON. */
function runPrevious(dir: string, file: string, env: Record<string, string>): Promise<unknown> {
  const pkg = (name: string) => join(dir, "node_modules", "@fluxvita", name);
  const bin = join(pkg("saveslot"), "dist", "bin.js");
  if (!existsSync(bin)) throw new Error(`SAVESLOT_TEST_PREVIOUS: no saveslot installed in ${dir}`);
  const { version } = JSON.parse(readFileSync(join(pkg("saveslot"), "package.json"), "utf8")) as {
    version: string;
  };
  const wanted = process.env["SAVESLOT_TEST_PREVIOUS_VERSION"];
  if (wanted !== undefined && wanted !== "" && wanted !== version) {
    throw new Error(`SAVESLOT_TEST_PREVIOUS holds saveslot ${version}, not ${wanted}`);
  }
  const url = (p: string) => pathToFileURL(p).href;
  return new Promise((resolve, reject) => {
    // From a file, not `-e`: the previous release's DB Worker is a thread of that process, and
    // inherits its flags (`--input-type` is taken only with `-e`).
    const c = spawn(process.execPath, [file], {
      env: {
        PATH: process.env["PATH"] ?? "",
        KERNEL: url(join(pkg("saveslot-kernel"), "dist", "index.js")),
        ANCHOR: url(join(pkg("saveslot-kernel"), "dist", "store", "anchor-file.js")),
        PGLITE: url(join(pkg("saveslot-store-pglite"), "dist", "index.js")),
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    c.stdout.setEncoding("utf8").on("data", (d: string) => {
      out += d;
    });
    c.stderr.setEncoding("utf8").on("data", (d: string) => {
      err += d;
    });
    c.on("error", reject);
    c.on("close", (code) =>
      code === 0
        ? resolve(JSON.parse(out))
        : reject(new Error(`the previous release's script ended (${code}): ${err}`)),
    );
  });
}

describe.skipIf(previous === undefined)(
  "a local store the previous release wrote, a deletion restating an item as having no value",
  () => {
    it(
      "opened by this build: its format, the item's source rows with no value sources, the same as a replay",
      async () => {
        const root = mkdtempSync(join(tmpdir(), "saveslot-previous-no-value-"));
        roots.push(root);
        const dir = join(root, "tenant");
        const script = join(root, "make.mjs");
        writeFileSync(script, MAKE);
        const made = (await runPrevious(previous as string, script, { DIR: dir })) as {
          row?: string;
          deletion?: number;
          format?: string;
          failed?: unknown;
        };
        expect(made.failed).toBeUndefined();
        expect(made.format).toBe("5");

        // This build opens it: the steps up to its own format run, the one from 5 to 6 among them.
        const s = await new PgliteBackend().open({ kind: "pglite", dir });
        const scratch = await new PgliteBackend().open(
          { kind: "pglite", dir: join(root, "scratch") },
          { create: true },
        );
        try {
          const format = await s.read((tx) =>
            tx.query<{ value: string }>("SELECT value FROM meta WHERE key = 'storage_format'"),
          );
          expect(format.rows[0]?.value).toBe(String(STORAGE_FORMAT_VERSION));
          // The write-back the deletion restated as having no value: its operation's source only.
          const rows = await s.read((tx) =>
            tx.query<{ n: number; source_kind: string; given_seq: unknown }>(
              `SELECT n, source_kind, given_seq FROM base_sources
                WHERE given_seq = $1 ORDER BY event_seq, field_id, k, n`,
              [made.deletion] as never,
            ),
          );
          expect(rows.rows.map((r) => [r.n, r.source_kind])).toEqual([[0, "operation"]]);
          // K12: the same as a replay of its log from an empty storage.
          expect((await reconcileLog({ live: s, scratch })).mismatches).toEqual([]);
        } finally {
          await scratch.close();
          await s.close();
        }
      },
      T,
    );
  },
);
