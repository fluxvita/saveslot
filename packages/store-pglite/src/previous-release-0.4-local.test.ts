// 0.4 and this build on a local store, the version that adds Artifacts (02-architecture §8
// «Each version's upgrade kind»): a store 0.4 wrote (storage format 6) is upgraded to this build's
// format when this build opens it, and is then the same as a replay of its log (K12); after that
// there is no going back to 0.4, which refuses it, and a store this build made, with
// `format_too_new`, and changes nothing. The server mode is the daemon's
// previous-release-0.4.test.ts.
//
// 0.4 is the release as published, installed outside the repository, in the directory
// SAVESLOT_TEST_PREVIOUS_0_4 names. Its kernel and backend run in a Node process of their own;
// this build runs in the test's process. Without the directory the file is skipped, and says so;
// with SAVESLOT_TEST_PREVIOUS_REQUIRED=1 its absence is an error. This build's PgliteBackend
// itself: in the run on PostgreSQL the tests' backend is PostgreSQL. Fictional names.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { reconcileLog, STORAGE_FORMAT_VERSION } from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const T = 180_000;

/** 0.4's install directory, or undefined when the file is skipped (said on stderr). */
function previousRelease(): string | undefined {
  const dir = process.env["SAVESLOT_TEST_PREVIOUS_0_4"];
  if (dir !== undefined && dir !== "") return dir;
  if (process.env["SAVESLOT_TEST_PREVIOUS_REQUIRED"] === "1") {
    throw new Error(
      "SAVESLOT_TEST_PREVIOUS_REQUIRED=1, but SAVESLOT_TEST_PREVIOUS_0_4 names no install",
    );
  }
  process.stderr.write(
    "skipped: 0.4 and this build on a local store (SAVESLOT_TEST_PREVIOUS_0_4 names no install of it)\n",
  );
  return undefined;
}
const previous = previousRelease();

const root = mkdtempSync(join(tmpdir(), "saveslot-previous-0.4-local-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

/** Runs `file` (a module) with 0.4's libraries named in its environment: the JSON it writes. */
function runPrevious(file: string, env: Record<string, string>): Promise<unknown> {
  const dir = previous as string;
  const pkg = (name: string) => join(dir, "node_modules", "@fluxvita", name);
  const bin = join(pkg("saveslot"), "dist", "bin.js");
  if (!existsSync(bin)) {
    throw new Error(`SAVESLOT_TEST_PREVIOUS_0_4: no saveslot installed in ${dir}`);
  }
  const { version } = JSON.parse(readFileSync(join(pkg("saveslot"), "package.json"), "utf8")) as {
    version: string;
  };
  if (!version.startsWith("0.4.")) {
    throw new Error(`SAVESLOT_TEST_PREVIOUS_0_4 holds saveslot ${version}, not one of 0.4`);
  }
  const url = (p: string) => pathToFileURL(p).href;
  return new Promise((resolve, reject) => {
    // From a file, not `-e`: 0.4's DB Worker is a thread of that process, and inherits its
    // flags (`--input-type` is taken only with `-e`).
    const c = spawn(process.execPath, [file], {
      env: {
        PATH: process.env["PATH"] ?? "",
        KERNEL: url(join(pkg("saveslot-kernel"), "dist", "index.js")),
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
        : reject(new Error(`0.4's script ended (${code}): ${err}`)),
    );
  });
}

/** 0.4's local backend opening the store in `DIR`: what it says, or that it opened it. */
const OPEN_LOCAL = `
const store = await import(process.env.PGLITE);
let out;
try {
  const s = await new store.PgliteBackend().open({ kind: "pglite", dir: process.env.DIR });
  await s.close();
  out = { opened: true };
} catch (e) {
  out = { refused: { name: e.name, code: e.code, message: e.message } };
}
process.stdout.write(JSON.stringify(out));
`;

/**
 * 0.4's kernel making a local store in `DIR`: a slot with a timeless table and two rows written.
 * Writes the storage format and the rows as 0.4's query gives them.
 */
const MAKE_LOCAL = `
const [kernel, store] = await Promise.all([import(process.env.KERNEL), import(process.env.PGLITE)]);
const TENANT = "tn_" + "4".repeat(26);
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
  for (const [amount, place] of [["12", "the canteen"], ["30", "the noodle bar"]]) {
    await kernel.write(s, ctx(), {
      sv: 1,
      idempotency_key: "k-" + ++k,
      evidence: [{ kind: "user_message", text: "lunch at " + place }],
      ops: [{ intent: "insert", table: "lunches", set: { amount, place } }],
    });
  }
  const q = await kernel.query(s, ctx(), { table: "lunches" });
  const format = await s.read((tx) => tx.query("SELECT value FROM meta WHERE key = 'storage_format'"));
  out = { format: format.rows[0]?.value, rows: q.rows.map((r) => r.fields ?? r) };
} catch (e) {
  out = { failed: { name: e.name, code: e.code, message: e.message } };
}
await s.close();
process.stdout.write(JSON.stringify(out));
`;

describe.skipIf(previous === undefined)("0.4 and this build on a local store", () => {
  /** The store in `dir` as this build reads it: `meta` but the owner's epoch, its relations. */
  async function state(dir: string): Promise<unknown> {
    const s = await new PgliteBackend().open({ kind: "pglite", dir });
    try {
      return await s.read(async (tx) => ({
        meta: (
          await tx.query("SELECT key, value FROM meta WHERE key <> 'ownership_epoch' ORDER BY key")
        ).rows,
        relations: (
          await tx.query(
            "SELECT n.nspname, c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') ORDER BY 1, 2",
          )
        ).rows,
      }));
    } finally {
      await s.close();
    }
  }

  /** 0.4 opening the store in `dir`: what it says. */
  async function previousOpens(dir: string): Promise<{ code: string; message: string }> {
    const script = join(root, "open-local.mjs");
    writeFileSync(script, OPEN_LOCAL);
    const r = (await runPrevious(script, { DIR: dir })) as {
      refused?: { code: string; message: string };
    };
    expect(r.refused).toBeDefined();
    return r.refused as { code: string; message: string };
  }

  const madeByPrevious = () => join(root, "local-0.4");

  it(
    "a store 0.4 wrote, opened by this build: upgraded to its format, the same as a replay of its log, the rows as 0.4 left them",
    async () => {
      const script = join(root, "make-local.mjs");
      writeFileSync(script, MAKE_LOCAL);
      const made = (await runPrevious(script, { DIR: madeByPrevious() })) as {
        format?: string;
        rows?: unknown[];
        failed?: unknown;
      };
      expect(made.failed).toBeUndefined();
      expect(Number(made.format)).toBeLessThan(STORAGE_FORMAT_VERSION);
      expect(JSON.stringify(made.rows)).toContain("the noodle bar");

      const s = await new PgliteBackend().open({ kind: "pglite", dir: madeByPrevious() });
      const scratch = await new PgliteBackend().open(
        { kind: "pglite", dir: join(root, "scratch") },
        { create: true },
      );
      try {
        const format = await s.read((tx) =>
          tx.query<{ value: string }>("SELECT value FROM meta WHERE key = 'storage_format'"),
        );
        expect(format.rows[0]?.value).toBe(String(STORAGE_FORMAT_VERSION));
        const places = await s.read((tx) =>
          tx.query<{ body: string }>("SELECT body FROM log_content WHERE body LIKE '%lunch at%'"),
        );
        expect(places.rows.length).toBe(2);
        // K12: the same as a replay of its log from an empty storage.
        expect((await reconcileLog({ live: s, scratch })).mismatches).toEqual([]);
      } finally {
        await scratch.close();
        await s.close();
      }
    },
    T,
  );

  it.each([
    ["0.4 wrote and this build upgraded", madeByPrevious],
    ["this build made", () => join(root, "local-this-build")],
  ] as const)(
    "a store %s: 0.4 refuses it when it opens it (format_too_new), and changes nothing",
    async (_, dir) => {
      if (dir() !== madeByPrevious()) {
        await (
          await new PgliteBackend().open({ kind: "pglite", dir: dir() }, { create: true })
        ).close();
      }
      const before = await state(dir());
      const refused = await previousOpens(dir());
      expect(refused.code).toBe("format_too_new");
      expect(refused.message).toContain(`storage format ${STORAGE_FORMAT_VERSION} is newer`);
      expect(await state(dir())).toEqual(before);
    },
    T,
  );
});
