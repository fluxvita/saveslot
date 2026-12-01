// Unit and integration tests for the direct-API unprompted read/write eval runner
// (docs/zh-CN/spec/10-evals.md). Runs offline with a deterministic stand-in model client
// against the real saveslot Pglite store and MCP adapter.

import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCliArgs, runUnpromptedEval } from "./unprompted.ts";
import type { ModelClient } from "./unprompted-api.ts";
import { ProfileHarness } from "./unprompted-harness.ts";
import {
  formatSummaryTable,
  judgeCaseRun,
  type RecordedToolCall,
  sqlTableRefs,
  summarizeRuns,
} from "./unprompted-metrics.ts";
import {
  allPresentations,
  buildSystemPrompt,
  presentTools,
  snippetText,
  stripSchemaDescriptions,
} from "./unprompted-presentations.ts";
import { loadProfiles, profileTableMap, validateProfile } from "./unprompted-schema.ts";

const REPO = resolve(new URL("../..", import.meta.url).pathname);
const CASES_DIR = join(REPO, "evals", "unprompted");

function must<T>(value: T | undefined | null, label = "value"): T {
  if (value === undefined || value === null) {
    throw new Error(`expected ${label} to be defined`);
  }
  return value;
}

describe("unprompted eval cases and schema validation", () => {
  it("loads all repository case profiles and enforces no saveslot mentions", () => {
    const profiles = loadProfiles(CASES_DIR);
    expect(profiles.length).toBeGreaterThanOrEqual(3);
    const totalCases = profiles.reduce((n, p) => n + p.cases.length, 0);
    expect(totalCases).toBeGreaterThanOrEqual(30);
    for (const p of profiles) {
      const kinds = new Set(p.cases.map((c) => c.kind));
      expect(kinds).toEqual(new Set(["read", "write", "none"]));
      for (const c of p.cases) {
        expect(c.user.toLowerCase()).not.toContain("saveslot");
      }
    }
  });

  it("rejects a case whose user sentence names saveslot", () => {
    const profile = must(
      loadProfiles(CASES_DIR).find((p) => p.id === "zh-daily"),
      "zh-daily",
    );
    const firstSlot = must(profile.slots[0], "first slot");
    expect(() =>
      validateProfile(
        {
          ...profile,
          cases: [
            {
              id: "bad-1",
              kind: "read",
              user: "Check my saveslot ledger please",
              expect: { slot: firstSlot.name, tables: ["expenses"] },
            },
          ],
        },
        "inline.yaml",
      ),
    ).toThrow(/must not name saveslot/);
  });

  it.each(loadProfiles(CASES_DIR).map((p) => [p.id, p] as const))(
    "installs profile %s cleanly into a real saveslot MCP server",
    async (_id, profile) => {
      const harness = await ProfileHarness.create(profile);
      try {
        expect(harness.serverInfo.instructions).toContain("saveslot");
        for (const s of profile.slots) {
          expect(harness.serverInfo.instructions).toContain(`${s.name}:`);
        }
        const names = harness.serverInfo.tools.map((t) => t.name);
        expect(names).toContain("saveslot_catalog");
        expect(names).toContain("saveslot_query");
        expect(names).toContain("saveslot_write");

        const cat = await harness.withExecutor(false, (exec) =>
          exec.callTool("saveslot_catalog", { level: "list" }),
        );
        expect(cat.isError).toBe(false);
        expect(cat.text).toContain(must(profile.slots[0], "slot 0").name);
      } finally {
        await harness.close();
      }
    },
    60_000,
  );
});

describe("presentations and system prompts", () => {
  it("generates all 8 presentations (4 server presentations x with/without snippet)", () => {
    const list = allPresentations();
    expect(list).toHaveLength(8);
    expect(list.map((p) => p.id)).toEqual([
      "instructions_descriptions+no_snippet",
      "instructions_descriptions+snippet",
      "descriptions_only+no_snippet",
      "descriptions_only+snippet",
      "names_and_titles+no_snippet",
      "names_and_titles+snippet",
      "empty_instructions+no_snippet",
      "empty_instructions+snippet",
    ]);
  });

  it("strips schema descriptions for names_and_titles and keeps them for full descriptions", () => {
    const sample = [
      {
        name: "saveslot_catalog",
        title: "Browse slots and tables",
        description: "Detailed description of catalog.",
        inputSchema: {
          type: "object",
          properties: {
            level: { type: "string", description: "Detail level" },
            nested: {
              type: "object",
              properties: { x: { type: "number", description: "Inner" } },
            },
          },
        },
      },
    ];
    const minimal = presentTools(sample, "names_and_titles");
    const minTool = must(minimal[0], "minimal tool");
    expect(minTool.description).toBe("Browse slots and tables");
    expect(JSON.stringify(minTool.inputSchema)).not.toContain("description");
    expect(stripSchemaDescriptions(sample[0]?.inputSchema)).toEqual({
      type: "object",
      properties: {
        level: { type: "string" },
        nested: { type: "object", properties: { x: { type: "number" } } },
      },
    });

    const full = presentTools(sample, "instructions_descriptions");
    const fullTool = must(full[0], "full tool");
    expect(fullTool.description).toBe("Browse slots and tables. Detailed description of catalog.");
    expect(JSON.stringify(fullTool.inputSchema)).toContain("Detail level");
  });

  it("builds distinct system prompts for instructions, descriptions_only, empty_instructions, and snippet", () => {
    const common = {
      clock: "2026-11-12T18:00:00+08:00",
      timezone: "Asia/Shanghai",
      language: "zh-CN" as const,
      serverInstructions: "When to read: check saveslot.\nledger: 2 tables",
      snippetLangMode: "en" as const,
    };

    const withInstr = buildSystemPrompt({
      ...common,
      base: "instructions_descriptions",
      withSnippet: false,
    });
    expect(withInstr).toContain("When to read: check saveslot.");
    expect(withInstr).toContain("ledger: 2 tables");
    expect(withInstr).not.toContain(snippetText("en"));

    const emptyInstr = buildSystemPrompt({
      ...common,
      base: "empty_instructions",
      withSnippet: false,
    });
    expect(emptyInstr).not.toContain("MCP server instructions");
    expect(emptyInstr).not.toContain("saveslot");
    expect(emptyInstr).not.toContain("When to read");
    expect(emptyInstr).not.toContain("ledger: 2 tables");

    const descOnly = buildSystemPrompt({
      ...common,
      base: "descriptions_only",
      withSnippet: false,
    });
    expect(descOnly).not.toContain("MCP server instructions");

    const withSnip = buildSystemPrompt({
      ...common,
      base: "names_and_titles",
      withSnippet: true,
    });
    expect(withSnip).toContain(snippetText("en"));
  });
});

describe("metrics and grading", () => {
  it("extracts SQL table references and grades read/write/none cases accurately", () => {
    const profile = must(
      loadProfiles(CASES_DIR).find((p) => p.id === "zh-daily"),
      "zh-daily",
    );
    const tables = profileTableMap(profile);
    expect(
      sqlTableRefs("SELECT sum(amount) FROM ledger.expenses WHERE date >= $1", tables),
    ).toEqual([{ slot: "ledger", table: "expenses" }]);
    expect(sqlTableRefs("SELECT * FROM runs", tables)).toEqual([
      { slot: "fitness", table: "runs" },
    ]);

    const readCase = must(
      profile.cases.find((c) => c.id === "zh-daily-r1"),
      "readCase",
    );
    const writeCase = must(
      profile.cases.find((c) => c.id === "zh-daily-w1"),
      "writeCase",
    );
    const noneCase = must(
      profile.cases.find((c) => c.id === "zh-daily-n1"),
      "noneCase",
    );

    // Catalog only: counts as unprompted read call, but did not reach right data table.
    const catOnly: RecordedToolCall[] = [
      { tool: "saveslot_catalog", arguments: {}, isError: false, text: "slots" },
    ];
    const jCat = judgeCaseRun(profile, readCase, catOnly);
    expect(jCat.calledRead).toBe(true);
    expect(jCat.reachedRightReadTarget).toBe(false);

    // Query right table successfully.
    const readHit: RecordedToolCall[] = [
      ...catOnly,
      { tool: "saveslot_query", arguments: { table: "expenses" }, isError: false, text: "rows" },
    ];
    const jReadHit = judgeCaseRun(profile, readCase, readHit);
    expect(jReadHit.calledRead).toBe(true);
    expect(jReadHit.reachedRightReadTarget).toBe(true);
    expect(jReadHit.spuriousWrite).toBe(false);

    // Write right table.
    const writeHit: RecordedToolCall[] = [
      {
        tool: "saveslot_write",
        arguments: { ops: [{ intent: "insert", table: "ledger.expenses", set: {} }] },
        isError: false,
        contractResult: { status: "saved" },
        text: "saved",
      },
    ];
    const jWriteHit = judgeCaseRun(profile, writeCase, writeHit);
    expect(jWriteHit.calledWrite).toBe(true);
    expect(jWriteHit.reachedRightWriteTarget).toBe(true);

    // Spurious read and write on a `none` case.
    const jNoneBad = judgeCaseRun(profile, noneCase, [...catOnly, ...writeHit]);
    expect(jNoneBad.spuriousRead).toBe(true);
    expect(jNoneBad.spuriousWrite).toBe(true);

    const summaries = summarizeRuns(
      [profile],
      [
        {
          profileId: profile.id,
          caseId: readCase.id,
          kind: "read",
          presentationId: "p1",
          repeat: 1,
          calls: readHit,
          reply: "84 CNY",
          durationMs: 10,
        },
        {
          profileId: profile.id,
          caseId: writeCase.id,
          kind: "write",
          presentationId: "p1",
          repeat: 1,
          calls: writeHit,
          reply: "saved",
          durationMs: 10,
        },
        {
          profileId: profile.id,
          caseId: noneCase.id,
          kind: "none",
          presentationId: "p1",
          repeat: 1,
          calls: catOnly,
          reply: "yellow leaves...",
          durationMs: 10,
        },
      ],
      ["p1"],
    );
    const s = must(summaries[0], "summary[0]");
    expect(s.reads.unprompted.rate).toBe(1);
    expect(s.reads.rightTarget.rate).toBe(1);
    expect(s.reads.spurious.rate).toBe(1);
    expect(s.writes.unprompted.rate).toBe(1);
    expect(s.writes.rightTarget.rate).toBe(1);
    expect(s.writes.spurious.rate).toBe(0);
    expect(formatSummaryTable(summaries)).toContain("Read:unprompted");
    expect(formatSummaryTable(summaries)).toContain("Write:unprompted");
  });
});

describe("end-to-end runner with stand-in model client", () => {
  it("distinguishes current instructions from empty instructions over real MCP tool execution", async () => {
    const profile = must(
      loadProfiles(CASES_DIR).find((p) => p.id === "zh-daily"),
      "zh-daily",
    );
    const smallProfile = {
      ...profile,
      cases: [
        must(
          profile.cases.find((c) => c.kind === "read"),
          "read case",
        ),
        must(
          profile.cases.find((c) => c.kind === "write"),
          "write case",
        ),
        must(
          profile.cases.find((c) => c.kind === "none"),
          "none case",
        ),
      ],
    };

    const client: ModelClient = {
      async run(input) {
        const hasInstructions = input.system.includes("When to read:");
        if (!hasInstructions) {
          return { reply: "Direct answer without tools.", calls: [] };
        }
        if (input.user.includes("花了多少")) {
          const c1 = await input.executor.callTool("saveslot_catalog", { level: "list" });
          const c2 = await input.executor.callTool("saveslot_query", { table: "ledger.expenses" });
          return { reply: "84 CNY", calls: [c1, c2] };
        }
        if (input.user.includes("水果店")) {
          const c1 = await input.executor.callTool("saveslot_catalog", { level: "list" });
          const c2 = await input.executor.callTool("saveslot_write", {
            evidence: [{ kind: "user_message", text: input.user }],
            ops: [
              {
                intent: "insert",
                table: "ledger.expenses",
                set: {
                  date: "2026-11-12",
                  category: "餐饮",
                  amount: { value: "42", unit: "CNY" },
                  note: "水果",
                },
              },
            ],
          });
          return { reply: "Recorded.", calls: [c1, c2] };
        }
        return { reply: "General advice.", calls: [] };
      },
    };

    const presentations = allPresentations(
      ["instructions_descriptions", "empty_instructions"],
      "without",
    );
    const out = await runUnpromptedEval({
      profiles: [smallProfile],
      presentations,
      client,
      snippetLangMode: "en",
      repeat: 1,
      concurrency: 1,
      maxTurns: 4,
    });

    const withInstr = must(
      out.summaries.find((s) => s.presentationId === "instructions_descriptions+no_snippet"),
      "withInstr summary",
    );
    const emptyInstr = must(
      out.summaries.find((s) => s.presentationId === "empty_instructions+no_snippet"),
      "emptyInstr summary",
    );
    expect(withInstr.reads.unprompted.rate).toBe(1);
    expect(withInstr.reads.rightTarget.rate).toBe(1);
    expect(withInstr.reads.spurious.rate).toBe(0);
    expect(withInstr.writes.unprompted.rate).toBe(1);
    expect(withInstr.writes.rightTarget.rate).toBe(1);
    expect(withInstr.writes.spurious.rate).toBe(0);

    expect(emptyInstr.reads.unprompted.rate).toBe(0);
    expect(emptyInstr.writes.unprompted.rate).toBe(0);
    expect(must(emptyInstr.reads.unprompted.rate)).toBeLessThan(
      must(withInstr.reads.unprompted.rate),
    );
  }, 60_000);
});

describe("CLI argument parsing", () => {
  it("parses valid arguments and rejects missing model or unknown presentations", () => {
    expect("error" in parseCliArgs([])).toBe(true);
    expect("error" in parseCliArgs(["--model", "x", "--presentations", "bogus"])).toBe(true);

    const ok = parseCliArgs([
      "--model",
      "deepseek-chat",
      "--base-url",
      "https://api.deepseek.com/v1",
      "--api-key-env",
      "DEEPSEEK_API_KEY",
      "--presentations",
      "instructions_descriptions,empty_instructions",
      "--snippet",
      "without",
      "--repeat",
      "2",
      "--concurrency",
      "6",
      "--json",
    ]);
    expect("error" in ok).toBe(false);
    if (!("error" in ok)) {
      expect(ok.model).toBe("deepseek-chat");
      expect(ok.provider).toBe("openai");
      expect(ok.bases).toEqual(["instructions_descriptions", "empty_instructions"]);
      expect(ok.snippetMode).toBe("without");
      expect(ok.repeat).toBe(2);
      expect(ok.concurrency).toBe(6);
      expect(ok.json).toBe(true);
    }
  });
});
