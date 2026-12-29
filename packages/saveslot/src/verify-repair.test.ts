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

async function saveslot(...argv: string[]) {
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
