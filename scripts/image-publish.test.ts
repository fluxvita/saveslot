// The image workflow's job that tags what was pushed (.github/workflows/image.yml, `publish`): its
// script run with a `docker` that answers as a registry slow to show what was just pushed.

import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const text = readFileSync(join(import.meta.dirname, "../.github/workflows/image.yml"), "utf8");
const publish = text.split(/^ {2}publish:\n/m)[1] as string;
const steps = publish.split(/^(?= {6}- )/m);
const step = (id: string) => steps.find((s) => s.includes(`- id: ${id}\n`)) ?? "";
/** The `run: |` block of a step, its indentation taken off. */
const script = (s: string) =>
  (/^ {8}run: \|\n((?: {10}.*\n|\n)+)/m.exec(s)?.[1] ?? "").replace(/^ {10}/gm, "");

const root = mkdtempSync(join(tmpdir(), "saveslot-image-publish-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const DIGEST = `sha256:${"a".repeat(64)}`;
let n = 0;
/** Runs the `tag` step; `failing` says which calls of `docker`, from 1, answer "not found". */
function tag(failing: readonly number[], digest = DIGEST) {
  const dir = join(root, String(++n));
  const bin = join(dir, "bin");
  const digests = join(dir, "digests");
  for (const d of [bin, digests]) mkdirSync(d, { recursive: true });
  for (const d of ["b", "c"]) writeFileSync(join(digests, d.repeat(64)), "");
  const calls = join(dir, "calls");
  const waits = join(dir, "waits");
  const output = join(dir, "output");
  for (const f of [calls, waits, output]) writeFileSync(f, "");
  const put = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}`);
    chmodSync(join(bin, name), 0o755);
  };
  put(
    "docker",
    `echo "$*" >> "${calls}"
at="$(wc -l < "${calls}" | tr -d ' ')"
case " ${failing.join(" ")} " in *" $at "*) echo "ERROR: not found" >&2; exit 1;; esac
case "$*" in *--format*) echo '{"digest":"${digest}"}';; *) echo "Name: the image";; esac
`,
  );
  put("sleep", `echo "$1" >> "${waits}"\n`);
  // As the runner starts a `run` with no `shell`: no pipefail.
  const file = join(dir, "step.sh");
  writeFileSync(file, script(step("tag")));
  const r = spawnSync("bash", ["-e", file], {
    cwd: digests,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env["PATH"]}`,
      GITHUB_OUTPUT: output,
      IMAGE: "ghcr.io/fluxvita/saveslot",
      TAGS: "ghcr.io/fluxvita/saveslot:1.2.3 ghcr.io/fluxvita/saveslot:latest",
      VERSION: "1.2.3",
    },
  });
  const lines = (f: string) => readFileSync(f, "utf8").split("\n").filter(Boolean);
  return {
    code: r.status,
    said: r.stdout + r.stderr,
    calls: lines(calls),
    waits: lines(waits),
    output: lines(output),
  };
}

describe("the image's tags, on a registry slow to show what was pushed", () => {
  it("all there at once: tagged, read, and the digest given, with no wait", () => {
    const r = tag([]);
    expect(r.said).not.toContain("::");
    expect(r.code).toBe(0);
    expect(r.output).toEqual([`digest=${DIGEST}`]);
    expect(r.waits).toEqual([]);
    expect(r.calls).toHaveLength(4);
    expect(r.calls[0]).toContain("create -t ghcr.io/fluxvita/saveslot:1.2.3 -t");
    expect(r.calls[3]).toContain(`inspect ghcr.io/fluxvita/saveslot@${DIGEST}`);
  });

  it.each([
    ["making the tags", [1, 2]],
    ["reading the tag", [2]],
    ["reading its digest, after it was read once", [3, 4]],
    ["reading it by its digest", [4]],
    ["each of them", [1, 3, 5, 7]],
  ] as const)("not found at %s: tried again, and the digest given", (_, failing) => {
    const r = tag(failing);
    expect(r.code).toBe(0);
    expect(r.output).toEqual([`digest=${DIGEST}`]);
    expect(r.waits).toHaveLength(failing.length);
    expect(r.calls).toHaveLength(4 + failing.length);
  });

  it("never found: the step fails, and gives no digest", () => {
    // From its digest's reading on: the failure an earlier form of the step passed over.
    const r = tag([3, 4, 5, 6, 7, 8, 9]);
    expect(r.code).not.toBe(0);
    expect(r.output).toEqual([]);
    expect(r.calls).toHaveLength(9);
  });

  it("an answer that is no digest: the step fails", () => {
    const r = tag([], "null");
    expect(r.code).toBe(1);
    expect(r.said).toContain("its digest could not be read");
    expect(r.output).toEqual([]);
  });
});

describe("the attestation, which an action makes", () => {
  it("is tried three times, each only after the one before it failed; the last failure fails the job", () => {
    const uses = steps.filter((s) => s.includes("uses: actions/attest-build-provenance@"));
    expect(uses.map((s) => /- id: (.*)/.exec(s)?.[1])).toEqual([
      "attest-1",
      "attest-2",
      "attest-3",
    ]);
    expect(new Set(uses.map((s) => /uses: (.*)/.exec(s)?.[1])).size).toBe(1);
    for (const s of uses) expect(s).toContain("continue-on-error: true");
    expect(uses[1]).toContain("if: steps.attest-1.outcome == 'failure'");
    expect(uses[2]).toContain("if: steps.attest-2.outcome == 'failure'");
    const last = steps.at(-1) as string;
    expect(last).toContain("if: steps.attest-3.outcome == 'failure'");
    expect(last).not.toContain("continue-on-error");
    const r = spawnSync("bash", ["-e", "-c", script(last)], {
      encoding: "utf8",
      env: { ...process.env, IMAGE: "i", TAGS: "i:1", DIGEST, GITHUB_REPOSITORY: "o/r" },
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("::error::The image itself is out: i:1");
  });
});
