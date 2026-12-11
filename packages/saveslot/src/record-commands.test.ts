// `saveslot record write` and `record undo` against the real service (06-cli §2 «What it does not
// do», §4.7): the MCP tool's arguments, as the contract's `write` over HTTP with the connection
// instance's token; the history names that instance as the writer. Without SAVESLOT_TOKEN the write is refused before anything is sent.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, resolveCredential } from "@fluxvita/saveslot-cli/testing";
import { type CommandIO, serviceCommand, socketFile } from "@fluxvita/saveslot-daemon";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dispatch } from "./dispatch.ts";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 });

const root = mkdtempSync(join(tmpdir(), "saveslot-record-"));
const home = join(root, "home");
const quiet: CommandIO = { out: () => {}, err: () => {} };
let token = "";
let instance = "";

async function saveslot(
  argv: string[],
  env: Record<string, string> = {},
): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await dispatch(
    [...argv, "--home", home],
    { NO_COLOR: "1", ...env },
    {
      out: (s) => {
        out += s;
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: false,
      stderrIsTTY: false,
    },
  );
  return { code, out, err };
}

beforeAll(async () => {
  expect((await saveslot(["init"])).code).toBe(0);
  expect((await saveslot(["start"])).code).toBe(0);
  expect(
    (await saveslot(["slot", "create", "plan", "--template", "budget", "--timezone", "UTC"])).code,
  ).toBe(0);
  const session = (await resolveCredential({ home, env: {} })).token;
  const issued = await createClient({
    socketPath: socketFile(home),
    token: session,
  }).connections.issue({ name: "test · shell" });
  token = issued.token as string;
  instance = issued.id;
});
afterAll(async () => {
  await serviceCommand("stop", ["--home", home], quiet);
  rmSync(root, { recursive: true, force: true });
});

const WRITE = {
  sv: 1,
  evidence: [{ kind: "user_message", text: "food 100 for November" }],
  ops: [
    {
      intent: "update",
      table: "budgets",
      entity_key: { category: "food" },
      valid_from: "2026-11-01",
      set: { amount: { value: "100", unit: "CNY" } },
    },
  ],
};

describe("record write and undo with a connection instance's token", () => {
  it("without SAVESLOT_TOKEN: refused (6), nothing written", async () => {
    const r = await saveslot(["record", "write", "--args", JSON.stringify(WRITE)]);
    expect(r.code).toBe(6);
    expect(r.err).toContain("saveslot connect shell");
    const read = await saveslot(["record", "read", "budgets", "--json"], { SAVESLOT_TOKEN: token });
    expect(JSON.parse(read.out).rows).toEqual([]);
  });

  it("write: MCP's receipt; the history names the instance; undo takes it back", async () => {
    const w = await saveslot(["record", "write", "--args", JSON.stringify(WRITE)], {
      SAVESLOT_TOKEN: token,
    });
    expect([w.code, w.err]).toEqual([0, ""]);
    // The receipt in the CLI's words, its next step a command.
    expect(w.out).toContain("Saved as #");
    expect(w.out).toContain("saveslot record undo");
    const read = JSON.parse(
      (await saveslot(["record", "read", "budgets", "--json"], { SAVESLOT_TOKEN: token })).out,
    );
    expect(read.rows).toHaveLength(1);
    const entity = read.rows[0].entity as string;
    const history = JSON.parse(
      (
        await saveslot(["history", "show", "budgets", entity, "--json"], {
          SAVESLOT_TOKEN: token,
        })
      ).out,
    );
    expect(JSON.stringify(history.entries[0])).toContain(instance);
    // A change on top of the first, then that change undone (the first creation is revoked, not undone).
    const again = await saveslot(
      [
        "record",
        "write",
        "--args",
        JSON.stringify({
          ...WRITE,
          evidence: [{ kind: "user_message", text: "food 200 for November" }],
          ops: [
            {
              ...WRITE.ops[0],
              ver: read.rows[0].ver,
              set: { amount: { value: "200", unit: "CNY" } },
            },
          ],
        }),
      ],
      { SAVESLOT_TOKEN: token },
    );
    expect([again.code, again.err]).toEqual([0, ""]);
    const latest = JSON.parse(
      (
        await saveslot(["history", "show", "budgets", entity, "--json"], {
          SAVESLOT_TOKEN: token,
        })
      ).out,
    ).entries[0].seq as number;
    const u = await saveslot(
      ["record", "undo", "--args", JSON.stringify({ table: "budgets", entity, undo: latest })],
      { SAVESLOT_TOKEN: token },
    );
    expect([u.code, u.err]).toEqual([0, ""]);
    const after = JSON.parse(
      (await saveslot(["record", "read", "budgets", "--json"], { SAVESLOT_TOKEN: token })).out,
    );
    expect(JSON.stringify(after.rows[0].values)).toContain('"100"');
  });

  it("a refusal: the contract's error, the exit code by its code", async () => {
    const r = await saveslot(
      ["record", "write", "--args", JSON.stringify({ ...WRITE, sv: 99 }), "--json"],
      { SAVESLOT_TOKEN: token },
    );
    const code = JSON.parse(r.out).error.code as string;
    expect(r.err).toContain(`error ${code}`);
    expect(r.code).not.toBe(0);
    expect(r.code).not.toBe(1);
  });
});
