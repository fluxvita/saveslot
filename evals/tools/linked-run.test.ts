// The runner with a connected source, end to end (./fixture.ts, ./linked-provider.ts): a variant
// whose slot has a linked table and whose fixture declares the provider. Installing the slot has
// the service resolve the table with the provider the runner started; a script step then reads it
// through the service, and gets the fixture's rows, fields and units as given. Runs the runner as
// a person would, in its own process: no agent step, so no host.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { stringify } from "yaml";

const root = mkdtempSync(join(tmpdir(), "saveslot-eval-linked-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const ROWS = [
  {
    start_at: "2026-11-07T23:10:00+08:00[Asia/Shanghai]",
    duration: { value: "410", unit: "min" },
  },
  {
    start_at: "2026-11-08T23:40:00+08:00[Asia/Shanghai]",
    duration: { value: "380", unit: "min" },
  },
];
const VARIANT = {
  id: "linked-run",
  title: "a connected source, read through the service",
  stage: "P4",
  clock: "2026-11-10T09:00:00+08:00",
  fixture: {
    slots: [
      {
        name: "health",
        timezone: "Asia/Shanghai",
        schema: {
          tables: [
            {
              name: "sleep_sessions",
              kind: "linked",
              description: "sleep sessions, from the phone",
              link: { provider: "channels", target: "phone/sleep_sessions" },
            },
          ],
        },
      },
    ],
    connections: [{ key: "A", name: "Eval host", scopes: ["saveslot.read"] }],
    linked: {
      channels: [
        {
          channel: "ch_phone",
          name: "Phone health",
          connected: true,
          last_sync: "2026-11-10T08:00:00+08:00",
          tables: [
            {
              table: "sleep_sessions",
              target: "phone/sleep_sessions",
              fields: [
                { name: "start_at", type: "zoned_datetime", description: "when it began" },
                {
                  name: "duration",
                  type: "quantity",
                  unit: "min",
                  scale: 0,
                  description: "how long",
                },
              ],
              time: { type: "event", field: "start_at" },
              structure_version: "1",
              default_window_hours: 720,
              rows: ROWS,
            },
          ],
        },
      ],
    },
  },
  steps: [{ script: [{ as: "A", op: "query", params: { table: "health.sleep_sessions" } }] }],
};

describe("the runner with a connected source", () => {
  it("installs a linked table resolved by its provider, and a read through the service gets the fixture's rows", () => {
    const file = join(root, "linked-run.yaml");
    writeFileSync(file, stringify(VARIANT));
    const run = join(root, "run");
    const r = spawnSync(
      process.execPath,
      [
        "--conditions=source",
        join(import.meta.dirname, "fixture.ts"),
        file,
        run,
        "--today",
        "2026-11-10",
      ],
      { encoding: "utf8", timeout: 120_000 },
    );
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);

    // The slot's draft: compiled, the linked table in it (its fields from the provider).
    const slot = JSON.parse(readFileSync(join(run, "calls", "00-slot-health.json"), "utf8"));
    expect(slot.status).toBe(200);

    // The script step's read: the fixture's rows, by the provider, with their units.
    const files = readdirSync(join(run, "calls")).filter((f) => !f.startsWith("00-"));
    const read = files
      .map((f) => JSON.parse(readFileSync(join(run, "calls", f), "utf8")))
      .find((c) => Array.isArray(c.result?.rows));
    expect(read, files.join(", ")).toBeDefined();
    // In the order the read gives them (newest first); compared by their time.
    const rows = (read.result.rows as Record<string, unknown>[])
      .map((x) => (x["values"] ?? x) as Record<string, unknown>)
      .sort((x, y) => String(x["start_at"]).localeCompare(String(y["start_at"])));
    expect(rows).toEqual(
      ROWS.map((x) =>
        expect.objectContaining({
          start_at: x.start_at,
          duration: expect.objectContaining({ value: x.duration.value, unit: "min" }),
        }),
      ),
    );

    // What the service asked the provider: the table resolved, then read.
    const got = JSON.parse(readFileSync(join(run, "linked-calls.json"), "utf8")) as {
      path: string;
    }[];
    expect(got.map((g) => g.path)).toEqual(expect.arrayContaining(["resolve", "read"]));
  }, 180_000);
});
