// `saveslot delete` against a real service (06-cli §4.6, §5.3, §5.4): the preview and its handle as
// JSON; a deletion by source shown, refused on `y`, confirmed by typing delete; a handle outdated
// by a write since its preview, refused without a terminal with the new handle (3), confirmed by
// that one with --yes; the same handle again, its receipt replayed; sources not there or pending
// deletion named; a deletion this version refuses; a deletion cancelled, the row back, the same
// cancellation again replayed.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, request, resolveCredential } from "@fluxvita/saveslot-cli/testing";
import { type CommandIO, serviceCommand, socketFile } from "@fluxvita/saveslot-daemon";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dispatch } from "./dispatch.ts";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 });

const root = mkdtempSync(join(tmpdir(), "saveslot-delete-"));
const home = join(root, "home");
const quiet: CommandIO = { out: () => {}, err: () => {} };
let token = "";

async function saveslot(argv: string[], answers?: string[], env: Record<string, string> = {}) {
  let out = "";
  let err = "";
  const asked: string[] = [];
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
      stdoutIsTTY: true,
      stderrIsTTY: true,
      stdinIsTTY: answers !== undefined,
      ask: async (p) => {
        asked.push(p);
        return answers?.shift();
      },
    },
  );
  return { code, out, err, asked };
}

const write = async (body: unknown) =>
  (await request({
    socketPath: socketFile(home),
    method: "POST",
    path: "/v1/writes",
    token,
    body,
  })) as { ops: { target: { row: string }; ver: string }[] };

/** A meal written with `said` as its evidence: its row, its version and its source. */
async function meal(said: string, day: string) {
  const w = await write({
    sv: 1,
    evidence: [{ kind: "user_message", text: said }],
    ops: [{ intent: "insert", table: "food.meals", set: { day, dish: "noodles" } }],
  });
  const found = JSON.parse((await saveslot(["source", "find", said, "--json"])).out) as {
    sources: { id: string }[];
  };
  return {
    row: w.ops[0]?.target.row as string,
    ver: w.ops[0]?.ver as string,
    source: found.sources[0]?.id as string,
  };
}

beforeAll(async () => {
  expect((await saveslot(["init"])).code).toBe(0);
  expect((await saveslot(["start"])).code).toBe(0);
  token = (await resolveCredential({ home, env: {} })).token;
  // No derived table: a deletion that reaches a table one reads is refused in this version.
  const file = join(root, "food.json");
  writeFileSync(
    file,
    JSON.stringify({
      timezone: "UTC",
      tables: [
        {
          name: "meals",
          kind: "base",
          description: "a meal",
          time: { type: "event", field: "day" },
          fields: [
            { name: "day", type: "date", required: true, description: "the day" },
            { name: "dish", type: "text", description: "what was eaten" },
          ],
        },
      ],
    }),
  );
  expect((await saveslot(["slot", "create", "food", "--file", file])).code).toBe(0);
});

afterAll(async () => {
  await serviceCommand("stop", ["--home", home], quiet);
  rmSync(root, { recursive: true, force: true });
});

describe("saveslot delete", () => {
  it("preview --json: the preview and its handle; nothing deleted", async () => {
    const m = await meal("a lunch to forget", "2026-11-10");
    const r = await saveslot(["deletion", "preview", "--source", m.source, "--json"]);
    expect(r.code).toBe(0);
    const p = JSON.parse(r.out) as { confirm: string; totals: { sources: number; rows: number } };
    expect(p.confirm).toMatch(/^dc_/);
    expect(p.totals).toMatchObject({ sources: 1, rows: 1 });
    // The kernel names a row's table without its slot here.
    const text = await saveslot(["deletion", "preview", "--source", m.source]);
    expect(text.out.split("\n")[0]).toBe(
      "Will delete 1 source, affecting 1 row, recomputing 0 derived values",
    );
    expect(text.out).toContain(`meals ${m.row} whole row deleted: day comes only from`);
    expect(text.out).toContain("These writes were not in effect and will take effect:\n  (none)");
    expect(text.out).toMatch(
      /^If confirmed now, it can be cancelled until \S+Z, unless a row it changes is written to or named as a premise\. /m,
    );
    expect(text.out).toMatch(/\nTo delete: saveslot deletion apply dc_\S+ \(valid until \S+Z\)$/m);
    const q = JSON.parse((await saveslot(["query", "food.meals", "--json"])).out) as {
      rows: { row: string }[];
    };
    expect(q.rows.map((x) => x.row)).toContain(m.row);
  });

  it("by source: shown, `y` refused (8), then confirmed by typing delete", async () => {
    const m = await meal("a dinner to forget", "2026-11-11");
    const no = await saveslot(["delete", "--source", m.source], ["y"]);
    expect(no.code).toBe(8);
    expect(no.asked).toEqual(["To confirm the deletion, type delete: "]);
    const yes = await saveslot(["delete", "--source", m.source], ["delete"]);
    expect(yes.code).toBe(0);
    expect(yes.err).toContain(`meals ${m.row} whole row deleted`);
    expect(yes.out).toMatch(/^Deleted: pi_\S+ \(#\d+\) · its grace period ends \S+Z$/m);
    expect(yes.out).toMatch(
      /^It can be cancelled until \S+Z, unless a row it changes is written to or named as a premise: saveslot deletion cancel pi_\S+$/m,
    );
    expect(yes.out).toContain("Kept after the deletion:");
    const q = JSON.parse((await saveslot(["query", "food.meals", "--json"])).out) as {
      rows: { row: string }[];
    };
    expect(q.rows.map((x) => x.row)).not.toContain(m.row);
  });

  it("cancel: asked y/N, the row back with a new ver; again, replayed", async () => {
    const m = await meal("a lunch to keep after all", "2026-11-14");
    const p = JSON.parse(
      (await saveslot(["deletion", "preview", "--source", m.source, "--json"])).out,
    ) as { confirm: string };
    const d = JSON.parse(
      (await saveslot(["deletion", "apply", p.confirm, "--yes", "--json"])).out,
    ) as { deletion: { id: string } };
    const id = d.deletion.id;
    const no = await saveslot(["deletion", "cancel", id], ["n"]);
    expect(no.code).toBe(8);
    const yes = await saveslot(["deletion", "cancel", id], ["y"]);
    expect(yes.code).toBe(0);
    expect(yes.asked).toHaveLength(1);
    expect(yes.out.split("\n")[0]).toMatch(new RegExp(`^Cancelled: ${id} · version iv_\\S+$`));
    expect(yes.out).toMatch(new RegExp(`^meals ${m.row} · ver \\S+$`, "m"));
    const q = JSON.parse((await saveslot(["query", "food.meals", "--json"])).out) as {
      rows: { row: string }[];
    };
    expect(q.rows.map((x) => x.row)).toContain(m.row);
    const again = await saveslot(["deletion", "cancel", id, "--yes"]);
    expect(again.code).toBe(0);
    expect(again.out.split("\n")[0]).toBe(
      "This deletion was cancelled already: its receipt again; nothing new was done",
    );
  });

  it("a write to a row a pending deletion affects: marked when read, the write's result names the deletion on that op, and it cannot be cancelled then", async () => {
    // `record write` takes a connection's token, not the user session's.
    const instance = (
      await createClient({ socketPath: socketFile(home), token }).connections.issue({
        name: "test · shell",
      })
    ).token as string;
    const kept = await meal("a snack to keep", "2026-11-16");
    const m = await meal("a snack to change", "2026-11-16");
    await write({
      sv: 1,
      evidence: [{ kind: "user_message", text: "the snack was a pear" }],
      ops: [
        { intent: "correct", table: "food.meals", row: m.row, ver: m.ver, set: { dish: "pear" } },
      ],
    });
    const found = JSON.parse(
      (await saveslot(["source", "find", "the snack was a pear", "--json"])).out,
    ) as { sources: { id: string }[] };
    const p = JSON.parse(
      (
        await saveslot([
          "deletion",
          "preview",
          "--source",
          found.sources[0]?.id as string,
          "--json",
        ])
      ).out,
    ) as { confirm: string };
    const { deletion } = JSON.parse(
      (await saveslot(["deletion", "apply", p.confirm, "--yes", "--json"])).out,
    ) as { deletion: { id: string; expires_at: string } };
    const shown = await saveslot(["query", "food.meals"]);
    expect(shown.out.split(`a deletion in its grace period (${deletion.id})`)).toHaveLength(2);

    const rows = (
      JSON.parse((await saveslot(["query", "food.meals", "--json"])).out) as {
        rows: { row: string; ver: string }[];
      }
    ).rows;
    const set = (row: string, dish: string) => ({
      intent: "correct",
      table: "food.meals",
      row,
      ver: rows.find((x) => x.row === row)?.ver,
      set: { dish },
    });
    const w = await saveslot(
      [
        "record",
        "write",
        "--args",
        JSON.stringify({
          sv: 1,
          evidence: [{ kind: "user_message", text: "an apple, and a plum" }],
          ops: [set(kept.row, "apple"), set(m.row, "plum")],
        }),
      ],
      undefined,
      { SAVESLOT_TOKEN: instance },
    );
    expect(w.code, w.err).toBe(0);
    const said = `${w.out}${w.err}`.split("\n").filter((l) => l.includes(deletion.id));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(
      `op 1: a row written to or named as a premise is affected by a deletion in its grace period (${deletion.id}, due ${deletion.expires_at}): after this write, that deletion can no longer be cancelled`,
    );
    const cancel = await saveslot(["deletion", "cancel", deletion.id, "--yes", "--json"]);
    expect(cancel.code).not.toBe(0);
    expect(JSON.parse(cancel.out)).toMatchObject({ error: { kind: "ops_after_deletion" } });
  });

  it("a write since the preview: apply --yes refused with the new handle (3); that one deletes; again, replayed", async () => {
    const m = await meal("a breakfast to forget", "2026-11-12");
    const p = JSON.parse(
      (await saveslot(["deletion", "preview", "--source", m.source, "--json"])).out,
    ) as { confirm: string };
    await write({
      sv: 1,
      evidence: [{ kind: "user_message", text: "it was rice" }],
      ops: [
        { intent: "correct", table: "food.meals", row: m.row, ver: m.ver, set: { dish: "rice" } },
      ],
    });
    const stale = await saveslot(["deletion", "apply", p.confirm, "--yes", "--json"]);
    expect(stale.code).toBe(3);
    const e = JSON.parse(stale.out) as { error: { code: string; confirm: string } };
    expect(e.error.code).toBe("preview_outdated");
    expect(e.error.confirm).toMatch(/^dc_/);
    expect(stale.err).toContain(`the new preview's handle: ${e.error.confirm}`);
    const done = await saveslot(["deletion", "apply", e.error.confirm, "--yes"]);
    expect(done.code).toBe(0);
    expect(done.err).toBe("");
    expect(done.out).toMatch(/^Deleted: pi_/m);
    const again = await saveslot(["deletion", "apply", e.error.confirm, "--yes"]);
    expect(again.code).toBe(0);
    expect(again.out.split("\n")[0]).toBe(
      "This deletion was confirmed already: its receipt again; nothing new was done",
    );
  });

  it("a source not there, and one a deletion is pending on: each named, the pending one with its deletion (4)", async () => {
    const m = await meal("a supper to forget", "2026-11-14");
    const done = await saveslot(["delete", "--source", m.source], ["delete"]);
    expect(done.code).toBe(0);
    const deletion = /^Deleted: (pi_\S+)/m.exec(done.out)?.[1] as string;
    const missing = "s_0000000000000000";
    const r = await saveslot(["delete", "--source", m.source, "--source", missing], []);
    expect(r.code).toBe(4);
    expect(r.asked).toEqual([]);
    expect(r.err).toContain(
      `  source ${m.source}: a deletion is pending on it (deletion ${deletion})`,
    );
    expect(r.err).toContain(`  source ${missing}: not there, or not visible to this connection`);
  });

  it("a deletion this version refuses (a premise names the row): 5, the kind said, nothing deleted", async () => {
    const m = await meal("a tea to forget", "2026-11-15");
    const other = await meal("a coffee to keep", "2026-11-15");
    await write({
      sv: 1,
      evidence: [{ kind: "user_message", text: "the coffee came with the tea" }],
      ops: [
        {
          intent: "correct",
          table: "food.meals",
          row: other.row,
          ver: other.ver,
          set: { dish: "coffee" },
          premises: [{ table: "food.meals", row: m.row, ver: m.ver }],
        },
      ],
    });
    const r = await saveslot(["delete", "--source", m.source, "--json"], []);
    expect(r.code).toBe(5);
    const e = JSON.parse(r.out) as { error: { code: string; reason: string; kind: string } };
    expect(e.error.code).toBe("not_in_this_version");
    expect(e.error).toMatchObject({ reason: "not_implemented", kind: "premise" });
    expect(r.asked).toEqual([]);
    const q = JSON.parse((await saveslot(["query", "food.meals", "--json"])).out) as {
      rows: { row: string }[];
    };
    expect(q.rows.map((x) => x.row)).toContain(m.row);
  });

  it("apply, asked: the preview again by its handle, shown, then confirmed", async () => {
    const m = await meal("a snack to forget", "2026-11-13");
    const p = JSON.parse(
      (await saveslot(["deletion", "preview", "--source", m.source, "--json"])).out,
    ) as { confirm: string };
    const r = await saveslot(["deletion", "apply", p.confirm], ["delete"]);
    expect(r.code).toBe(0);
    expect(r.err).toContain(`meals ${m.row} whole row deleted`);
    expect(r.out).toMatch(/^Deleted: pi_/m);
  });
});
