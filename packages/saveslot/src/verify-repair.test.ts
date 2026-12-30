// `saveslot verify --repair` whole, against a real service (06-cli §4.8; 04-contract §17
// `values.repair`): a log 0.6.0 wrote, where a cancelled deletion left 5 kg as 5 g on each kind of
// table, is imported; the values are listed, confirmed, put right, and read back.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { type CommandIO, serviceCommand } from "@fluxvita/saveslot-daemon";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dispatch } from "./dispatch.ts";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 });

const root = mkdtempSync(join(tmpdir(), "saveslot-verify-repair-"));
const home = join(root, "home");
const quiet: CommandIO = { out: () => {}, err: () => {} };
const TABLES = ["none", "event", "state"];

const saveslot = (...argv: string[]) => run(home, ...argv);
async function run(home: string, ...argv: string[]) {
  let out = "";
  let err = "";
  const code = await dispatch(
    [...argv, "--home", home],
    { NO_COLOR: "1" },
    {
      out: (s) => {
        out += s;
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: true,
      stderrIsTTY: true,
    },
  );
  return { code, out, err };
}

/** The amounts of each table, as they read now. */
async function amounts(): Promise<string[][]> {
  const all: string[][] = [];
  for (const t of TABLES) {
    const r = await saveslot("record", "read", `home.${t}`, "--json");
    expect(r.err).toBe("");
    const { rows } = JSON.parse(r.out) as { rows: { values: { amount: { value: string } } }[] };
    all.push(rows.map((x) => x.values.amount.value).sort());
  }
  return all;
}

const verified = async () => {
  const r = await saveslot("verify", "--json");
  expect(r.code).toBe(0);
  return JSON.parse(r.out) as { events: number; values: { wrong: unknown[] } };
};

/** The `values.resettled` events in an export of the log. */
let made = 0;
async function resettled(): Promise<number> {
  const file = join(root, `out${++made}.ndjson`);
  expect((await saveslot("export", "-o", file)).code).toBe(0);
  return readFileSync(file, "utf8").split('"values.resettled"').length - 1;
}

beforeAll(async () => {
  expect((await saveslot("init")).code).toBe(0);
  expect((await saveslot("start")).code).toBe(0);
  const old = join(root, "old.ndjson");
  writeFileSync(
    old,
    gunzipSync(
      readFileSync(
        fileURLToPath(
          new URL(
            "../../test-backend/fixtures/old-unit/v0.6.0/cancelled.ndjson.gz",
            import.meta.url,
          ),
        ),
      ),
    ),
  );
  const r = await saveslot("import", old, "--yes");
  expect(r.code, r.err).toBe(0);
});

afterAll(async () => {
  await serviceCommand("stop", ["--home", home], quiet);
  rmSync(root, { recursive: true, force: true });
});

describe("saveslot verify --repair", () => {
  it("lists the values, and once confirmed they are right, in the log too", async () => {
    const was = await amounts();
    const found = await verified();
    expect(found.values.wrong.length).toBeGreaterThanOrEqual(TABLES.length);
    expect(await resettled()).toBe(0);

    const r = await saveslot("verify", "--repair", "--yes");
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain(`put right: ${found.values.wrong.length}`);

    expect(await amounts()).not.toEqual(was);
    const after = await verified();
    expect(after.values.wrong).toEqual([]);
    expect(after.events).toBeGreaterThan(found.events);
    expect(await resettled()).toBeGreaterThan(0);

    const again = await saveslot("verify", "--repair", "--yes");
    expect(again.code).toBe(0);
    expect(again.out).toContain("no value differs from what the log gives");
    expect((await verified()).events).toBe(after.events);
  });
});

// The write that gave the field deleted after the repair, the field made optional before: the export
// has a repair that lists `amount` alone, over a row `note` is left of (09-event-format §5.14).
describe("saveslot verify --repair, then a deletion", () => {
  const [from, to] = [join(root, "from"), join(root, "to")];
  afterAll(async () => {
    for (const h of [from, to]) await serviceCommand("stop", ["--home", h], quiet);
  });

  it("exports what another store imports, and reads the same", async () => {
    const samples = JSON.parse(
      gunzipSync(
        readFileSync(
          fileURLToPath(
            new URL(
              "../../test-backend/fixtures/resettled-loosened/0.6.0.json.gz",
              import.meta.url,
            ),
          ),
        ),
      ).toString("utf8"),
    ) as Record<string, { log: string[] }>;
    const old = join(root, "loosened.ndjson");
    writeFileSync(old, `${samples["state 2026-03-25 optional"]?.log.join("\n")}\n`);
    const ok = async (h: string, ...argv: string[]) => {
      const r = await run(h, ...argv);
      expect(r.code, `${argv.join(" ")}: ${r.err}`).toBe(0);
      return r.out;
    };
    const read = async (h: string) =>
      (
        JSON.parse(await ok(h, "record", "read", "home.budget", "--json")) as {
          rows: { valid_from: string; valid_to: string | null; values: unknown }[];
        }
      ).rows.map((x) => [x.valid_from, x.valid_to, x.values]);
    for (const h of [from, to]) {
      await ok(h, "init");
      await ok(h, "start");
    }
    await ok(from, "import", old, "--yes");
    expect(await ok(from, "verify", "--repair", "--yes")).toContain("put right: 1");
    const found = JSON.parse(await ok(from, "source", "find", "said one", "--json")) as {
      sources: { id: string }[];
    };
    const preview = JSON.parse(
      await ok(from, "deletion", "preview", "--source", found.sources[0]?.id as string, "--json"),
    ) as { confirm: string };
    await ok(from, "deletion", "apply", preview.confirm, "--yes");
    const left = await read(from);
    expect(JSON.stringify(left)).toContain("n2");

    const file = join(root, "after.ndjson");
    await ok(from, "export", "-o", file);
    await ok(to, "import", file, "--yes");
    expect(await read(to)).toEqual(left);
  });
});
