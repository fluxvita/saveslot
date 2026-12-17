// The Artifact deletion register in local mode (12-artifacts/04-lifecycle §2): its file, its
// writes, and a file it cannot read refused, never rebuilt.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ArtifactRegisterError } from "./artifact-register.ts";
import {
  ARTIFACT_REGISTER_FORMAT,
  artifactRegisterFile,
  artifactRegisterProblem,
  FileArtifactRegister,
} from "./artifact-register-file.ts";

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});
const control = (): string => {
  const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-register-"));
  roots.push(root);
  const dir = join(root, "control");
  mkdirSync(dir, { mode: 0o700 });
  return dir;
};

const T1 = `tn_${"1".repeat(26)}`;
const T2 = `tn_${"2".repeat(26)}`;
const A = `ar_${"A".repeat(16)}`;
const B = `ar_${"B".repeat(16)}`;
const AT = "2026-12-12T09:00:00.000Z";

describe("FileArtifactRegister", () => {
  it("a tenant never written reads as empty; entries added, replaced and removed; the count only rises", async () => {
    const file = artifactRegisterFile(control());
    const r = new FileArtifactRegister(file);
    expect(await r.read(T1)).toEqual({ redeletedUpTo: 0, entries: [] });
    await r.put(T1, { artifact: A, at: AT, attempt: "a1", state: "intent" });
    await r.put(T1, { artifact: B, at: AT, attempt: "a1", state: "intent" });
    await r.put(T1, { artifact: A, at: AT, attempt: "a1", state: "deleted" });
    await r.put(T2, { artifact: A, at: AT, attempt: "a1", state: "deleted" });
    await r.remove(T1, B);
    await r.setRedeletedUpTo(T1, 2);
    await r.setRedeletedUpTo(T1, 1);
    expect(await r.read(T1)).toEqual({
      redeletedUpTo: 2,
      entries: [{ artifact: A, at: AT, attempt: "a1", state: "deleted" }],
    });
    expect((await r.read(T2)).entries).toEqual([
      { artifact: A, at: AT, attempt: "a1", state: "deleted" },
    ]);
    // On disk, of its form, read back by another instance as written.
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
      format: ARTIFACT_REGISTER_FORMAT,
    });
    expect(await new FileArtifactRegister(file).read(T1)).toEqual(await r.read(T1));
  });

  it("a deleted entry stays: a later put of the same Artifact does not replace it; an intent is replaced", async () => {
    const r = new FileArtifactRegister(artifactRegisterFile(control()));
    await r.put(T1, { artifact: A, at: AT, attempt: "a1", state: "deleted" });
    await r.put(T1, {
      artifact: A,
      at: "2026-12-12T09:05:00.000Z",
      attempt: "a1",
      state: "intent",
    });
    await r.put(T1, { artifact: B, at: AT, attempt: "a1", state: "intent" });
    await r.put(T1, {
      artifact: B,
      at: "2026-12-12T09:05:00.000Z",
      attempt: "a1",
      state: "intent",
    });
    expect((await r.read(T1)).entries).toEqual([
      { artifact: A, at: AT, attempt: "a1", state: "deleted" },
      { artifact: B, at: "2026-12-12T09:05:00.000Z", attempt: "a1", state: "intent" },
    ]);
  });

  it("a temporary file a crash left is removed when the register is opened, and never read", async () => {
    const dir = control();
    const file = artifactRegisterFile(dir);
    writeFileSync(`${file}.${"0".repeat(32)}.tmp`, "{not the register");
    const r = new FileArtifactRegister(file);
    expect(readdirSync(dir)).toEqual([]);
    expect(await r.read(T1)).toEqual({ redeletedUpTo: 0, entries: [] });
  });

  const bad: Array<[string, string, "register_corrupt" | "register_too_new"]> = [
    ["not JSON", "{", "register_corrupt"],
    ["an unknown key", JSON.stringify({ format: 1, tenants: {}, extra: 1 }), "register_corrupt"],
    [
      "an entry with text in it",
      JSON.stringify({
        format: 1,
        tenants: {
          [T1]: {
            redeleted_up_to: 0,
            entries: [{ artifact: A, at: AT, attempt: "a1", state: "deleted", title: "x" }],
          },
        },
      }),
      "register_corrupt",
    ],
    [
      "an Artifact twice",
      JSON.stringify({
        format: 1,
        tenants: {
          [T1]: {
            redeleted_up_to: 0,
            entries: [
              { artifact: A, at: AT, attempt: "a1", state: "deleted" },
              { artifact: A, at: AT, attempt: "a1", state: "intent" },
            ],
          },
        },
      }),
      "register_corrupt",
    ],
    ["a newer format", JSON.stringify({ format: 2, tenants: {} }), "register_too_new"],
  ];
  it.each(bad)(
    "%s: refused, never rebuilt; doctor's check says so and changes nothing",
    async (_, text, reason) => {
      const file = artifactRegisterFile(control());
      writeFileSync(file, text);
      const r = new FileArtifactRegister(file);
      await expect(r.read(T1)).rejects.toMatchObject({ code: "unavailable", reason });
      await expect(
        r.put(T1, { artifact: B, at: AT, attempt: "a1", state: "intent" }),
      ).rejects.toBeInstanceOf(ArtifactRegisterError);
      expect(readFileSync(file, "utf8")).toBe(text);
      expect(artifactRegisterProblem(file)?.reason).toBe(reason);
    },
  );

  it("doctor's check: no file, or a good one, is no problem", async () => {
    const file = artifactRegisterFile(control());
    expect(artifactRegisterProblem(file)).toBeUndefined();
    await new FileArtifactRegister(file).put(T1, {
      artifact: A,
      at: AT,
      attempt: "a1",
      state: "deleted",
    });
    expect(artifactRegisterProblem(file)).toBeUndefined();
  });
});
