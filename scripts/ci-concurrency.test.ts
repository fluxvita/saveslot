// How a run of ci.yml gives way to the next one (.github/workflows/ci.yml, its `concurrency`),
// what its shards leave out (nothing), and what a required check passes on.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const text = readFileSync(join(import.meta.dirname, "../.github/workflows/ci.yml"), "utf8");
const [head, body] = text.split(/^jobs:\n/m) as [string, string];

interface Job {
  readonly name: string;
  readonly text: string;
  /** Its `if`, `` when it has none. */
  readonly when: string;
  readonly matrix: readonly string[];
}
const jobs: Job[] = body.split(/^(?= {2}[a-z][a-z0-9-]*:\n)/m).flatMap((t) => {
  const name = /^ {2}([a-z0-9-]+):\n/.exec(t)?.[1];
  if (name === undefined) return [];
  const matrix = /^ {6}matrix:\n((?: {8}.*\n)+)/m.exec(t)?.[1] ?? "";
  return [
    {
      name,
      text: t,
      when: /^ {4}if: (.*)$/m.exec(t)?.[1] ?? "",
      // `include` adds to a combination, or names its own: no value of it tells two jobs apart here.
      matrix: [...matrix.matchAll(/^ {8}([a-z0-9_-]+):/gm)]
        .map((m) => m[1] as string)
        .filter((k) => k !== "include"),
    },
  ];
});
const onPullRequests = jobs.filter((j) => !j.when.includes("github.event_name != 'pull_request'"));

describe("on a pull request, a push's run and the one before it", () => {
  it("the run has no group with another: none of its jobs waits for the old run to end", () => {
    expect(/^concurrency:\n {2}group: (.*)$/m.exec(head)?.[1]).toBe(
      "ci-${{ github.event_name == 'push' && github.ref || github.run_id }}",
    );
  });

  it("each job has a group of its own name and all its matrix values, and cancels the old one", () => {
    expect(onPullRequests.map((j) => j.name)).toContain("check-unit-shard");
    for (const j of onPullRequests) {
      const values = j.matrix.map((k) => `-\${{ matrix.${k} }}`).join("");
      expect(
        /^ {4}concurrency:\n {6}group: (.*)\n {6}cancel-in-progress: (.*)$/m
          .exec(j.text)
          ?.slice(1, 3),
        j.name,
      ).toEqual([
        `ci-\${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || github.run_id }}-${j.name}${values}`,
        "true",
      ]);
    }
  });

  it("the jobs that stand for shards run whatever happened: a skipped required check counts as passed", () => {
    const standing = jobs.filter((j) => /^ {4}needs: .*-shard$/m.test(j.text));
    expect(standing.map((j) => j.name)).toEqual(["check-prop", "check-unit", "test-postgres"]);
    for (const j of standing) {
      expect(j.when, j.name).toMatch(/^always\(\)/);
      expect(j.text, j.name).toContain('[ "$SHARDS" = success ]');
    }
  });

  it("the shards run are all the shards there are: one left out would leave its tests out unseen", () => {
    const sharded = jobs.filter((j) => j.matrix.includes("shard"));
    expect(sharded.map((j) => j.name)).toEqual([
      "check-unit-shard",
      "check-prop-shard",
      "test-postgres-shard",
    ]);
    for (const j of sharded) {
      const shards = (/^ {8}shard: \[(.*)\]$/m.exec(j.text)?.[1] ?? "").split(", ").map(Number);
      expect(shards, j.name).toEqual(shards.map((_, i) => i + 1));
      const of = [...j.text.matchAll(/matrix\.shard \}\}\/(\d+)/g)].map((m) => Number(m[1]));
      // In the job's name and in what it runs.
      expect(of, j.name).toEqual([shards.length, shards.length]);
    }
  });

  it("what makes a required check pass is written once, word for word", () => {
    const job = (name: string) => jobs.find((j) => j.name === name) as Job;
    /** A job's last step or steps, from `from` to the blank line before the next job. */
    const from = (j: Job, at: string) => {
      const i = j.text.indexOf(at);
      return i < 0 ? "" : (j.text.slice(i).split("\n\n")[0] as string).trimEnd();
    };
    for (const part of ["unit", "prop"]) {
      const standing = job(`check-${part}`);
      expect(standing.when).toBe("always() && inputs.postgres_only != true");
      expect(from(standing, "    steps:\n")).toBe(
        [
          "    steps:",
          "      - env:",
          `          SHARDS: \${{ needs.check-${part}-shard.result }}`,
          "        run: |",
          `          echo "the shards of test:${part}: $SHARDS"`,
          '          [ "$SHARDS" = success ]',
        ].join("\n"),
      );
      const shard = job(`check-${part}-shard`);
      const count = shard.text.match(/shard: \[.*?(\d+)\]/)?.[1];
      const run = "      - run: node scripts/doc-tests.ts";
      expect(from(shard, run)).toBe(`${run} ${part} --shard=\${{ matrix.shard }}/${count}`);
    }
    expect(text).not.toMatch(/^\s*(- )?continue-on-error:/m);
    // The other required checks: on every pull request, each step of them.
    const always = "github.event_name == 'pull_request'";
    for (const [name, when] of [
      ["title", always],
      ["dco", always],
      ["forbidden-terms", `${always} || github.event_name == 'push'`],
      ["secrets", `${always} || github.event_name == 'push'`],
      ["check", "inputs.postgres_only != true"],
    ] as const) {
      expect(job(name).when, name).toBe(when);
      expect(job(name).text, name).not.toMatch(/^ {6}(- | {2})if:/m);
    }
    // Its steps have conditions: it passes without its test when the request does not touch it.
    expect(job("age-interop").when).toBe("inputs.postgres_only != true");
  });

  it("a run by hand of test-postgres alone leaves out the rest, and only when asked to", () => {
    const left = "inputs.postgres_only != true";
    const out = jobs.filter((j) => j.when.includes("postgres_only"));
    expect(out.map((j) => j.name).sort()).toEqual([
      "age-interop",
      "check",
      "check-browser",
      "check-prop",
      "check-prop-shard",
      "check-unit",
      "check-unit-shard",
    ]);
    for (const j of out) expect([left, `always() && ${left}`], j.name).toContain(j.when);
    expect(head).toMatch(/^ {6}postgres_only:\n {8}.*\n {8}type: boolean\n {8}default: false$/m);
    expect(jobs.find((j) => j.name === "test-postgres-shard")?.when).toBe(
      "github.event_name != 'pull_request'",
    );
  });

  // Both report on the same commit, and which of two results of a name counts for the merge is not
  // known for sure: a run by hand must not have one to give.
  it("a run by hand reports under no required check's name, whether its job runs or is skipped", () => {
    const byHand = "${{ github.event_name == 'workflow_dispatch' && ' (by hand)' || '' }}";
    // The required checks, as the rule names them.
    const required = [
      "title",
      "dco",
      "forbidden-terms",
      "secrets",
      "check-static (Node 24.22.3)",
      "check-unit (Node 24.22.3)",
      "check-prop (Node 24.22.3)",
      "age-interop",
    ];
    /** The names a job reports under, by hand and not; a skipped one may leave them as written. */
    const names = (j: Job, hand: boolean) => {
      const written = /^ {4}name: (.*)$/m.exec(j.text)?.[1] ?? j.name;
      const said = written
        .replace(byHand, hand ? " (by hand)" : "")
        .replace("${{ matrix.node }}", "24.22.3");
      return ["static", "unit", "prop"].map((p) => said.replace("${{ matrix.part }}", p));
    };
    const all = (hand: boolean) => new Set(jobs.flatMap((j) => names(j, hand)));
    for (const r of required) {
      expect(all(false), r).toContain(r);
      expect(all(true), r).not.toContain(r);
    }
  });
});
