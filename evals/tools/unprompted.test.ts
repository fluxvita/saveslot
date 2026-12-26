// Unit and integration tests for the direct-API unprompted read/write eval runner
// (docs/zh-CN/spec/10-evals.md). Runs offline with a deterministic stand-in model client
// against the real saveslot Pglite store and MCP adapter.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NOT_IN_THIS_VERSION } from "@fluxvita/saveslot-contract";
import { afterAll, describe, expect, it } from "vitest";
import { INSTRUCTIONS } from "../../packages/server/src/mcp/texts.ts";
import { parseCliArgs, runUnpromptedEval } from "./unprompted.ts";
import type { ModelClient } from "./unprompted-api.ts";
import { ProfileHarness } from "./unprompted-harness.ts";
import {
  formatSummaryTable,
  judgeCaseRun,
  profilesOfSplit,
  type RecordedToolCall,
  replyHasAnswer,
  sqlTableRefs,
  summarizeRuns,
} from "./unprompted-metrics.ts";
import {
  allPresentations,
  applyInstructionsOverride,
  BASE_PRESENTATIONS,
  buildSystemPrompt,
  instructionsOverrideProblem,
  presentTools,
  snippetText,
  splitServerInstructions,
  stripSchemaDescriptions,
} from "./unprompted-presentations.ts";
import { loadProfiles, profileTableMap, validateProfile } from "./unprompted-schema.ts";

/** `record_lookup` is not offered in this version: the cases that call it wait for it. */
const LOOKUP_WITHHELD = NOT_IN_THIS_VERSION.has("record_lookup");

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));

const SERVER_INSTRUCTIONS = [
  "saveslot is this user's long-term record.",
  "When to read: original wording.",
  INSTRUCTIONS.slotsLead,
  "fitness: 2 tables",
].join("\n");

const overrideDirs: string[] = [];
afterAll(() => {
  for (const dir of overrideDirs) rmSync(dir, { recursive: true, force: true });
});

/** Writes an override to a fresh temporary file and returns its path. */
function overrideFile(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), "unprompted-override-"));
  overrideDirs.push(dir);
  const path = join(dir, "override.md");
  writeFileSync(path, text);
  return path;
}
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

  it("loads the conversations others can read: a context for each, the same slots as its one-to-one profile", () => {
    const shared = loadProfiles(join(CASES_DIR, "shared"));
    const plain = new Map(loadProfiles(CASES_DIR).map((p) => [p.id, p]));
    expect(shared.length).toBeGreaterThanOrEqual(2);
    for (const p of shared) {
      expect(p.context, p.id).toBeDefined();
      // Messages that do not ask for the user's records outnumber those that do.
      const none = p.cases.filter((c) => c.kind === "none").length;
      expect(none, p.id).toBeGreaterThan(p.cases.length - none);
      expect(new Set(p.cases.map((c) => c.kind))).toEqual(new Set(["read", "write", "none"]));
      const base = must(plain.get(p.id.replace(/-group$/, "")), `${p.id}'s one-to-one profile`);
      expect(p.slots).toEqual(base.slots);
      expect(p.seed).toEqual(base.seed);
    }
    // One-to-one profiles have no context.
    for (const p of plain.values()) expect(p.context, p.id).toBeUndefined();
  });

  it("rejects a context that names saveslot", () => {
    const profile = must(
      loadProfiles(join(CASES_DIR, "shared")).find((p) => p.id === "zh-daily-group"),
      "zh-daily-group",
    );
    const { file: _file, ...raw } = { ...profile, context: "群里有人在问 SaveSlot 的事。" };
    expect(() => validateProfile(raw, "inline.yaml")).toThrow(/context must not name saveslot/);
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

  it("rejects an unknown split, and an answer on a case that is not a read", () => {
    const profile = must(
      loadProfiles(CASES_DIR).find((p) => p.id === "zh-daily"),
      "zh-daily",
    );
    expect(profile.split).toBe("dev");
    expect(() => validateProfile({ ...profile, split: "test" }, "inline.yaml")).toThrow(
      /split must be "dev" or "holdout"/,
    );
    const write = must(
      profile.cases.find((c) => c.kind === "write"),
      "write case",
    );
    expect(() =>
      validateProfile({ ...profile, cases: [{ ...write, answer: ["42"] }] }, "inline.yaml"),
    ).toThrow(/must not define answer/);
  });

  it("states no answer that the question itself already contains", () => {
    // A reply that repeats the question would otherwise count as a right answer.
    const echoed = loadProfiles(CASES_DIR)
      .flatMap((p) => p.cases)
      .flatMap((c) =>
        (c.answer ?? []).flatMap((entry) =>
          entry
            .split("|")
            .filter((alt) => replyHasAnswer(c.user, [alt]))
            .map((alt) => `${c.id}: "${alt}" is in the question; ask so the answer is not`),
        ),
      );
    expect(echoed).toEqual([]);
  });

  it("has dev and holdout profiles, and read cases with answers in both", () => {
    const profiles = loadProfiles(CASES_DIR);
    for (const split of ["dev", "holdout"] as const) {
      const answered = profiles
        .filter((p) => p.split === split)
        .flatMap((p) => p.cases)
        .filter((c) => c.answer !== undefined);
      expect(answered.length).toBeGreaterThanOrEqual(8);
    }
  });

  it.each(loadProfiles(CASES_DIR).map((p) => [p.id, p] as const))(
    "installs profile %s cleanly into a real saveslot MCP server",
    async (_id, profile) => {
      const harness = await ProfileHarness.create(profile);
      try {
        expect(harness.serverInfo.instructions).toContain("SaveSlot");
        for (const s of profile.slots) {
          expect(harness.serverInfo.instructions).toContain(`${s.name}:`);
        }
        const names = harness.serverInfo.tools.map((t) => t.name);
        expect(names).toContain("slot_list");
        expect(names).toContain("record_read");
        expect(names).toContain("record_write");

        const cat = await harness.withExecutor((exec) => exec.callTool("slot_list", {}));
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
  it("generates the 8 default presentations (4 server presentations x with/without snippet)", () => {
    const list = allPresentations();
    expect(list).toHaveLength(8);
    expect(list.map((p) => p.id)).toEqual([
      "instructions_descriptions+no_snippet",
      "instructions_descriptions+snippet",
      "descriptions_only+no_snippet",
      "descriptions_only+snippet",
      "names_and_titles+no_snippet",
      "names_and_titles+snippet",
      "slot_list_only+no_snippet",
      "slot_list_only+snippet",
    ]);
  });

  it("strips schema descriptions for names_and_titles and keeps them for full descriptions", () => {
    const sample = [
      {
        name: "slot_list",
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

  it("builds distinct requests across all five presentations and isolates static guidance vs slot list", () => {
    const serverInstructions = [
      "saveslot is this user's long-term record.",
      "When to read: check saveslot.",
      INSTRUCTIONS.slotsLead,
      "fitness: 2 tables",
      "ledger: 2 tables",
    ].join("\n");
    const sampleTools = [
      {
        name: "slot_list",
        title: "Browse slots and tables",
        description: "List slots and tables.",
        inputSchema: {
          type: "object",
          properties: { level: { type: "string", description: "Detail level" } },
        },
      },
    ];
    const common = {
      clock: "2026-11-12T18:00:00+08:00",
      timezone: "Asia/Shanghai",
      language: "zh-CN" as const,
      serverInstructions,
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

    const slotListOnly = buildSystemPrompt({
      ...common,
      base: "slot_list_only",
      withSnippet: false,
    });
    expect(slotListOnly).toContain("MCP server instructions");
    expect(slotListOnly).not.toContain("When to read");
    expect(slotListOnly).toContain(INSTRUCTIONS.slotsLead);
    expect(slotListOnly).toContain("fitness: 2 tables");
    expect(slotListOnly).toContain("ledger: 2 tables");

    const descOnly = buildSystemPrompt({
      ...common,
      base: "descriptions_only",
      withSnippet: false,
    });
    expect(descOnly).not.toContain("MCP server instructions");
    expect(descOnly).not.toContain("ledger: 2 tables");

    const namesAndTitles = buildSystemPrompt({
      ...common,
      base: "names_and_titles",
      withSnippet: false,
    });
    expect(namesAndTitles).toBe(descOnly);

    // Direct pairwise assertions so the presentations cannot silently collapse again.
    expect(withInstr).not.toBe(slotListOnly);
    expect(slotListOnly).not.toBe(descOnly);
    expect(withInstr).not.toBe(descOnly);

    for (const withSnippet of [false, true]) {
      const payloads = BASE_PRESENTATIONS.map((base) =>
        JSON.stringify({
          system: buildSystemPrompt({ ...common, base, withSnippet }),
          tools: presentTools(sampleTools, base),
        }),
      );
      expect(new Set(payloads).size).toBe(BASE_PRESENTATIONS.length);
    }

    const withSnip = buildSystemPrompt({
      ...common,
      base: "names_and_titles",
      withSnippet: true,
    });
    expect(withSnip).toContain(snippetText("en"));

    // A profile's context goes right after the base lines, before the snippet and instructions.
    const context = "你是群聊「湖边跑团」里的群助手，你的每条回复群里所有人都看得到。";
    const inGroup = buildSystemPrompt({
      ...common,
      base: "instructions_descriptions",
      withSnippet: true,
      context,
    });
    const parts = inGroup.split("\n\n");
    expect(parts[1]).toBe(context);
    expect(inGroup.indexOf(context)).toBeLessThan(inGroup.indexOf(snippetText("en")));
    expect(inGroup.indexOf(context)).toBeLessThan(inGroup.indexOf("When to read: check saveslot."));
  });

  it("splits server instructions and preserves each profile's slot list under --instructions-file", () => {
    const serverInstructions = [
      "saveslot is this user's long-term record.",
      "When to read: original wording.",
      INSTRUCTIONS.slotsLead,
      "fitness: 2 tables",
      "ledger: 2 tables",
    ].join("\n");

    const split = splitServerInstructions(serverInstructions);
    expect(split.staticGuidance).toBe(
      "saveslot is this user's long-term record.\nWhen to read: original wording.",
    );
    expect(split.slotList).toBe(`${INSTRUCTIONS.slotsLead}\nfitness: 2 tables\nledger: 2 tables`);

    const replaced = applyInstructionsOverride(
      serverInstructions,
      "When to read: look whenever the user talks about their own things.",
    );
    expect(replaced).toContain(
      "When to read: look whenever the user talks about their own things.",
    );
    expect(replaced).not.toContain("original wording");
    expect(replaced).toContain("fitness: 2 tables");
    expect(replaced).toContain("ledger: 2 tables");

    const withPlaceholder = applyInstructionsOverride(
      serverInstructions,
      "Header\n{{SLOT_LIST}}\n",
    );
    expect(withPlaceholder).toBe(
      `Header\n${INSTRUCTIONS.slotsLead}\nfitness: 2 tables\nledger: 2 tables`,
    );

    const emptyOverride = applyInstructionsOverride(serverInstructions, "   \n");
    expect(emptyOverride).toBe(split.slotList);
  });

  it("refuses an --instructions-file with text after {{SLOT_LIST}}, or the placeholder twice", () => {
    // slot_list_only keeps everything from the slot list's lead line on, so trailing text
    // would be measured as part of the slot list.
    for (const override of ["Header\n{{SLOT_LIST}}\nFooter", "{{SLOT_LIST}}\n{{SLOT_LIST}}"]) {
      expect(instructionsOverrideProblem(override)).toBeDefined();
      expect(() => applyInstructionsOverride(SERVER_INSTRUCTIONS, override)).toThrow(/refused/);
      const parsed = parseCliArgs(["--model", "x", "--instructions-file", overrideFile(override)]);
      expect("error" in parsed && parsed.error).toMatch(/--instructions-file .*SLOT_LIST/);
    }
  });

  it("refuses an --instructions-file that already holds a slot list", () => {
    // A copy of the full live instructions would put two slot lists in the system prompt.
    const noSlots = SERVER_INSTRUCTIONS.replace(
      /^This user's slots[\s\S]*$/m,
      INSTRUCTIONS.noSlots.schema,
    );
    for (const override of [SERVER_INSTRUCTIONS, noSlots]) {
      expect(instructionsOverrideProblem(override)).toMatch(/already contains a slot list/);
      expect(() => applyInstructionsOverride(SERVER_INSTRUCTIONS, override)).toThrow(/refused/);
      const parsed = parseCliArgs(["--model", "x", "--instructions-file", overrideFile(override)]);
      expect("error" in parsed && parsed.error).toMatch(/already contains a slot list/);
    }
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
    expect(
      sqlTableRefs('SELECT sum(amount) FROM "ledger"."expenses" JOIN `fitness`.`runs`', tables),
    ).toEqual([
      { slot: "ledger", table: "expenses" },
      { slot: "fitness", table: "runs" },
    ]);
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
      { tool: "slot_list", arguments: {}, isError: false, text: "slots" },
    ];
    const jCat = judgeCaseRun(profile, readCase, catOnly);
    expect(jCat.calledRead).toBe(true);
    expect(jCat.reachedRightReadTarget).toBe(false);

    // Query right table successfully.
    const readHit: RecordedToolCall[] = [
      ...catOnly,
      { tool: "record_read", arguments: { table: "expenses" }, isError: false, text: "rows" },
    ];
    const jReadHit = judgeCaseRun(profile, readCase, readHit);
    expect(jReadHit.calledRead).toBe(true);
    expect(jReadHit.reachedRightReadTarget).toBe(true);
    expect(jReadHit.spuriousWrite).toBe(false);

    // A lookup reached the table its answer names; an ambiguous one reached none.
    const lookupOf = (contractResult: Record<string, unknown>): RecordedToolCall[] => [
      {
        tool: "record_lookup",
        arguments: { about: "spending" },
        isError: false,
        contractResult,
        text: "",
      },
    ];
    const jLookupHit = judgeCaseRun(
      profile,
      readCase,
      lookupOf({ status: "answered", table: "ledger.expenses" }),
    );
    expect(jLookupHit.calledRead).toBe(true);
    expect(jLookupHit.reachedRightReadTarget).toBe(true);
    const jLookupTie = judgeCaseRun(
      profile,
      readCase,
      lookupOf({ status: "ambiguous", candidates: [{ table: "ledger.expenses" }] }),
    );
    expect(jLookupTie.calledRead).toBe(true);
    expect(jLookupTie.reachedRightReadTarget).toBe(false);

    // Write right table successfully.
    const writeHit: RecordedToolCall[] = [
      {
        tool: "record_write",
        arguments: { ops: [{ intent: "insert", table: "ledger.expenses", set: {} }] },
        isError: false,
        contractResult: { status: "saved" },
        text: "saved",
      },
    ];
    const jWriteHit = judgeCaseRun(profile, writeCase, writeHit);
    expect(jWriteHit.calledWrite).toBe(true);
    expect(jWriteHit.reachedRightWriteTarget).toBe(true);

    // Refused write (e.g. unknown_field) counts as an attempted write call, not a right-target hit.
    const writeRefused: RecordedToolCall[] = [
      {
        tool: "record_write",
        arguments: { ops: [{ intent: "insert", table: "ledger.expenses", set: { bogus: 1 } }] },
        isError: true,
        contractResult: { error: { code: "unknown_field" } },
        text: "unknown field",
      },
    ];
    const jWriteRefused = judgeCaseRun(profile, writeCase, writeRefused);
    expect(jWriteRefused.calledWrite).toBe(true);
    expect(jWriteRefused.reachedRightWriteTarget).toBe(false);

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
        {
          profileId: profile.id,
          caseId: readCase.id,
          kind: "read",
          presentationId: "p1",
          repeat: 2,
          calls: [],
          reply: "",
          durationMs: 10,
          error: "HTTP 500: upstream timeout",
        },
      ],
      ["p1"],
    );
    const s = must(summaries[0], "summary[0]");
    expect(s.errorCount).toBe(1);
    expect(s.reads.unprompted.total).toBe(1);
    expect(s.reads.unprompted.rate).toBe(1);
    expect(s.reads.rightTarget.rate).toBe(1);
    expect(s.reads.spurious.rate).toBe(1);
    expect(s.writes.unprompted.rate).toBe(1);
    expect(s.writes.rightTarget.rate).toBe(1);
    expect(s.writes.spurious.rate).toBe(0);
    // zh-daily-r1 states its answer (36 + 48): the read run's reply "84 CNY" has it.
    expect(s.reads.answer.hits).toBe(1);
    expect(s.reads.answer.total).toBe(1);
    // Three runs called saveslot: 2 + 1 + 1 calls, none refused.
    expect(s.calls.perCase).toBeCloseTo(4 / 3);
    expect(s.calls.refused.hits).toBe(0);
    expect(s.calls.refused.total).toBe(4);
    const table = formatSummaryTable(summaries);
    expect(table).toContain("Read:unprompted");
    expect(table).toContain("Write:unprompted");
    expect(table).toContain("Errors");
    expect(table).toContain("Read:answer");
    expect(table).toContain("Calls/case");
    expect(table).toContain("Refused");
    expect(table).toContain("1");
    // Only one repeat has a usable run, so no spread is reported.
    expect(s.reads.unprompted.spread).toBeNull();
    expect(table).not.toContain("spread");
  });

  it("finds a stated answer in the reply, in the forms a number is written in", () => {
    expect(replyHasAnswer("这个月一共花了 84 元。", ["84"])).toBe(true);
    expect(replyHasAnswer("Total: 1,234.00 CNY", ["1234"])).toBe(true);
    expect(replyHasAnswer("合计 １２３４ 元", ["1234"])).toBe(true);
    expect(replyHasAnswer("合计 184 元", ["84"])).toBe(false);
    expect(replyHasAnswer("about 84.5", ["84"])).toBe(false);
    expect(replyHasAnswer("Last swim: Nov 3", ["11-03|11月3|nov 3"])).toBe(true);
    expect(replyHasAnswer("餐饮 84 元，最多的是餐饮", ["84", "餐饮"])).toBe(true);
    expect(replyHasAnswer("84 元", ["84", "餐饮"])).toBe(false);
    expect(replyHasAnswer("平均每晚 6 小时 37 分钟", ["6.625|6小时37"])).toBe(true);
    expect(replyHasAnswer("上一次是 11 月 15 日", ["11月15"])).toBe(true);
    expect(replyHasAnswer("6 小时 370 分钟", ["6小时37"])).toBe(false);
    // Digits grouped by a comma or a no-break space are one number; by a plain space, two.
    expect(replyHasAnswer("Total: 2,300", ["2300"])).toBe(true);
    expect(replyHasAnswer("Total: 2\u00a0300", ["2300"])).toBe(true);
    expect(replyHasAnswer("Total: 2\u202f300\u202f000", ["2300000"])).toBe(true);
    expect(replyHasAnswer("2 300-calorie meals", ["2300"])).toBe(false);
  });

  it("counts refused saveslot calls and leaves other tools out of the counts", () => {
    const profile = must(
      loadProfiles(CASES_DIR).find((p) => p.id === "zh-daily"),
      "zh-daily",
    );
    const readCase = must(
      profile.cases.find((c) => c.id === "zh-daily-r1"),
      "readCase",
    );
    const calls: RecordedToolCall[] = [
      { tool: "record_sql", arguments: { sql: "SELECT" }, isError: true, text: "Refused" },
      { tool: "record_sql", arguments: { sql: "SELECT" }, isError: false, text: "84" },
      { tool: "web_search", arguments: {}, isError: true, text: "n/a" },
    ];
    const j = judgeCaseRun(profile, readCase, calls, "一共 84 元");
    expect(j.calls).toBe(2);
    expect(j.refused).toBe(1);
    expect(j.answered).toBe(true);
    expect(judgeCaseRun(profile, readCase, calls).answered).toBe(false);
    const noAnswer = must(
      profile.cases.find((c) => c.kind === "none"),
      "none case",
    );
    expect(judgeCaseRun(profile, noAnswer, calls, "84").answered).toBeNull();
  });

  it("reports each rate's spread across repeats", () => {
    const profile = must(
      loadProfiles(CASES_DIR).find((p) => p.id === "zh-daily"),
      "zh-daily",
    );
    const readCases = profile.cases.filter((c) => c.kind === "read").slice(0, 2);
    expect(readCases).toHaveLength(2);
    const catalogCall: RecordedToolCall = {
      tool: "slot_list",
      arguments: {},
      isError: false,
      text: "{}",
    };
    // Repeat 1: both read cases call a read tool; repeat 2: one of them does; repeat 3: none
    // does (the third run errored and is left out of both the rate and the spread).
    const run = (caseIdx: number, repeat: number, called: boolean, error?: string) => ({
      profileId: profile.id,
      caseId: must(readCases[caseIdx], "read case").id,
      kind: "read" as const,
      presentationId: "p1",
      repeat,
      calls: called ? [catalogCall] : [],
      reply: "",
      durationMs: 1,
      ...(error !== undefined ? { error } : {}),
    });
    const summaries = summarizeRuns(
      [profile],
      [
        run(0, 1, true),
        run(1, 1, true),
        run(0, 2, true),
        run(1, 2, false),
        run(0, 3, false, "HTTP 429"),
      ],
      ["p1"],
    );
    const s = must(summaries[0], "summary[0]");
    expect(s.reads.unprompted.hits).toBe(3);
    expect(s.reads.unprompted.total).toBe(4);
    expect(s.reads.unprompted.spread).toBeCloseTo(0.5);
    // No `none` runs: the spurious-read rate and its spread are both absent.
    expect(s.reads.spurious.rate).toBeNull();
    expect(s.reads.spurious.spread).toBeNull();
    expect(formatSummaryTable(summaries)).toContain("75.0% (3/4; spread 50.0pp)");
  });

  it("divides calls per case by runs that called, and right answers by runs whose case states one", () => {
    const profile = must(
      loadProfiles(CASES_DIR).find((p) => p.id === "zh-daily"),
      "zh-daily",
    );
    const withAnswer = must(
      profile.cases.find((c) => c.kind === "read" && c.answer !== undefined),
      "read case with an answer",
    );
    const withoutAnswer = must(
      profile.cases.find((c) => c.kind === "read" && c.answer === undefined),
      "read case without an answer",
    );
    const sql = (isError: boolean): RecordedToolCall => ({
      tool: "record_sql",
      arguments: { sql: "SELECT 1" },
      isError,
      text: "",
    });
    const run = (caseId: string, calls: RecordedToolCall[], reply: string) => ({
      profileId: profile.id,
      caseId,
      kind: "read" as const,
      presentationId: "p1",
      repeat: 1,
      calls,
      reply,
      durationMs: 1,
    });
    const s = must(
      summarizeRuns(
        [profile],
        [
          run(withAnswer.id, [sql(true), sql(false)], "nothing that matches"),
          // A read without an answer: counted in calls, not in right answers.
          run(withoutAnswer.id, [sql(false)], "anything"),
          // No call at all: counted in neither the calls per case nor the refusals.
          run(withAnswer.id, [], "nothing that matches"),
        ],
        ["p1"],
      )[0],
      "summary[0]",
    );
    expect(s.reads.answer.total).toBe(2);
    expect(s.reads.answer.hits).toBe(0);
    expect(s.calls.perCase).toBeCloseTo(3 / 2);
    expect(s.calls.refused.hits).toBe(1);
    expect(s.calls.refused.total).toBe(3);
  });

  it("runs one split's profiles, and summarizes dev and holdout apart", () => {
    const profile = must(
      loadProfiles(CASES_DIR).find((p) => p.id === "zh-daily"),
      "zh-daily",
    );
    const held = { ...profile, id: "zh-daily-held", split: "holdout" as const };
    expect(profile.split).toBe("dev");
    expect(profilesOfSplit([profile, held], "dev").map((p) => p.id)).toEqual(["zh-daily"]);
    expect(profilesOfSplit([profile, held], "holdout").map((p) => p.id)).toEqual(["zh-daily-held"]);
    expect(profilesOfSplit([profile, held], "all").map((p) => p.id)).toEqual([
      "zh-daily",
      "zh-daily-held",
    ]);
    for (const split of ["dev", "holdout"] as const) {
      expect(profilesOfSplit(loadProfiles(CASES_DIR), split).every((p) => p.split === split)).toBe(
        true,
      );
    }

    const readCase = must(
      profile.cases.find((c) => c.kind === "read"),
      "read case",
    );
    const run = (profileId: string, presentationId: string, called: boolean) => ({
      profileId,
      caseId: readCase.id,
      kind: "read" as const,
      presentationId,
      repeat: 1,
      calls: called ? [{ tool: "slot_list", arguments: {}, isError: false, text: "{}" }] : [],
      reply: "",
      durationMs: 1,
    });
    const summaries = summarizeRuns(
      [held, profile],
      [run(held.id, "p1", false), run(profile.id, "p1", true), run(profile.id, "p2", true)],
      ["p1", "p2"],
    );
    expect(summaries.map((s) => `${s.split}/${s.presentationId}`)).toEqual([
      "dev/p1",
      "dev/p2",
      "holdout/p1",
      "holdout/p2",
    ]);
    const rate = (split: string, pres: string) =>
      summaries.find((s) => s.split === split && s.presentationId === pres)?.reads.unprompted;
    expect(rate("dev", "p1")?.rate).toBe(1);
    expect(rate("holdout", "p1")?.rate).toBe(0);
    expect(rate("holdout", "p2")?.total).toBe(0);
    expect(formatSummaryTable(summaries)).toContain("holdout");
  });
});

describe("end-to-end runner with stand-in model client", () => {
  it("distinguishes current instructions from slot_list_only and preserves slot lists under override", async () => {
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

    const seenSystems: Record<string, string> = {};
    const client: ModelClient = {
      async run(input) {
        const key = input.system.includes("check SaveSlot first")
          ? "instructions_descriptions"
          : input.system.includes("ledger:")
            ? "slot_list_only"
            : "descriptions_only";
        seenSystems[key] = input.system;
        const hasInstructions = input.system.includes("check SaveSlot first");
        if (!hasInstructions) {
          return { reply: "Direct answer without tools.", calls: [] };
        }
        if (input.user.includes("花了多少")) {
          const c1 = await input.executor.callTool("slot_list", {});
          const c2 = await input.executor.callTool("record_read", { table: "ledger.expenses" });
          return { reply: "84 CNY", calls: [c1, c2] };
        }
        if (input.user.includes("水果店")) {
          const c1 = await input.executor.callTool("slot_list", {});
          const c2 = await input.executor.callTool("record_write", {
            sv: 1,
            idempotency_key: "test-write-zh-daily-w1",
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
          expect(c2.isError, c2.text).toBe(false);
          return { reply: "Recorded.", calls: [c1, c2] };
        }
        return { reply: "General advice.", calls: [] };
      },
    };

    const presentations = allPresentations(
      ["instructions_descriptions", "descriptions_only", "slot_list_only"],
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

    expect(seenSystems["instructions_descriptions"]).toContain("check SaveSlot first");
    expect(seenSystems["instructions_descriptions"]).toContain("ledger: 2 tables");
    expect(seenSystems["slot_list_only"]).not.toContain("check SaveSlot first");
    expect(seenSystems["slot_list_only"]).toContain("ledger: 2 tables");
    expect(seenSystems["descriptions_only"]).not.toContain("ledger: 2 tables");

    const withInstr = must(
      out.summaries.find((s) => s.presentationId === "instructions_descriptions+no_snippet"),
      "withInstr summary",
    );
    const slotListOnly = must(
      out.summaries.find((s) => s.presentationId === "slot_list_only+no_snippet"),
      "slotListOnly summary",
    );
    expect(withInstr.reads.unprompted.rate).toBe(1);
    expect(withInstr.reads.rightTarget.rate).toBe(1);
    expect(withInstr.reads.spurious.rate).toBe(0);
    expect(withInstr.writes.unprompted.rate).toBe(1);
    expect(withInstr.writes.rightTarget.rate).toBe(1);
    expect(withInstr.writes.spurious.rate).toBe(0);

    expect(slotListOnly.reads.unprompted.rate).toBe(0);
    expect(slotListOnly.writes.unprompted.rate).toBe(0);
    expect(must(slotListOnly.reads.unprompted.rate)).toBeLessThan(
      must(withInstr.reads.unprompted.rate),
    );
  }, 90_000);

  it("preserves each profile's live slot list when --instructions-file overrides static guidance", async () => {
    const profile = must(
      loadProfiles(CASES_DIR).find((p) => p.id === "zh-daily"),
      "zh-daily",
    );
    const minimalProfile = {
      ...profile,
      slots: profile.slots.slice(0, 2),
      seed: [],
      cases: [
        must(
          profile.cases.find((c) => c.kind === "none"),
          "none case",
        ),
      ],
    };
    const overrideSystems: string[] = [];
    await runUnpromptedEval({
      profiles: [minimalProfile],
      presentations: allPresentations(["instructions_descriptions"], "without"),
      client: {
        async run(input) {
          overrideSystems.push(input.system);
          return { reply: "ok", calls: [] };
        },
      },
      snippetLangMode: "en",
      instructionsOverride: "Custom A/B wording for saveslot.",
      repeat: 1,
      concurrency: 1,
      maxTurns: 1,
    });
    const sys = must(overrideSystems[0], "override system prompt");
    expect(sys).toContain("Custom A/B wording for saveslot.");
    expect(sys).not.toContain("When to read:");
    for (const s of minimalProfile.slots) {
      expect(sys).toContain(`${s.name}:`);
    }
  }, 90_000);
});

describe("the profiles on values written in rows (evals/unprompted/values)", () => {
  const values = loadProfiles(join(CASES_DIR, "values"));
  // These call `record_lookup` over MCP, which this version does not offer (NOT_IN_THIS_VERSION):
  // they run again once it is offered.
  const lookupIn = async (id: string, about: string) => {
    const harness = await ProfileHarness.create(
      must(
        values.find((p) => p.id === id),
        id,
      ),
    );
    try {
      return await harness.withExecutor(
        async (exec) =>
          (await exec.callTool("record_lookup", { about, period: "this month" }))
            .contractResult as {
            status: string;
            table?: string;
            queries?: { summary?: { params?: unknown[] } };
          },
      );
    } finally {
      await harness.close();
    }
  };

  it.skipIf(LOOKUP_WITHHELD)(
    "a payee of three words counts once: the table name its case asks about wins",
    async () => {
      // The case asks for the subscription; the payee counts once (3), the name (4) wins.
      const r = await lookupIn("en-values", "Blue Bottle Coffee subscription");
      expect(r).toMatchObject({ status: "answered", table: "household.subscriptions" });
      // The payee alone still leads to the expenses.
      expect(await lookupIn("en-values", "Blue Bottle Coffee")).toMatchObject({
        status: "answered",
        table: "spending.expenses",
      });
    },
    90_000,
  );

  it.skipIf(LOOKUP_WITHHELD)(
    "a store run into a table alias gives no condition: the whole table's total",
    async () => {
      const together = await lookupIn("zh-values", "盒马买菜");
      expect(together).toMatchObject({ status: "answered", table: "spending.groceries" });
      expect(together.queries?.summary?.params).not.toContain("盒马");
      // Spaced apart, the store is a condition.
      expect((await lookupIn("zh-values", "盒马 买菜")).queries?.summary?.params).toContain("盒马");
    },
    90_000,
  );
});

describe("CLI argument parsing", () => {
  it("--hints is on unless off is given, and takes only on or off", () => {
    const on = parseCliArgs(["--model", "x"]);
    const off = parseCliArgs(["--model", "x", "--hints", "off"]);
    expect("error" in on ? on : on.hints).toBe(true);
    expect("error" in off ? off : off.hints).toBe(false);
    expect("error" in parseCliArgs(["--model", "x", "--hints", "maybe"])).toBe(true);
  });

  it("parses valid arguments and rejects missing model or unknown presentations", () => {
    expect("error" in parseCliArgs([])).toBe(true);
    expect("error" in parseCliArgs(["--model", "x", "--presentations", "bogus"])).toBe(true);
    // tool_search: not in the default, and refused with fewer than 12 turns.
    const plain = parseCliArgs(["--model", "x"]);
    expect("error" in plain ? [] : plain.bases).not.toContain("tool_search");
    expect("error" in parseCliArgs(["--model", "x", "--presentations", "tool_search"])).toBe(true);
    const sixTurns = parseCliArgs([
      "--model",
      "x",
      "--presentations",
      "tool_search",
      "--max-turns",
      "6",
    ]);
    expect("error" in sixTurns ? sixTurns.error : "").toMatch(
      /^tool_search needs --max-turns 12 or more/,
    );
    const elevenTurns = parseCliArgs([
      "--model",
      "x",
      "--presentations",
      "tool_search",
      "--max-turns",
      "11",
    ]);
    expect("error" in elevenTurns ? elevenTurns.error : "").toMatch(
      /^tool_search needs --max-turns 12 or more/,
    );
    const searching = parseCliArgs([
      "--model",
      "x",
      "--presentations",
      "tool_search",
      "--max-turns",
      "12",
    ]);
    expect("error" in searching ? searching.error : searching.bases).toEqual(["tool_search"]);

    const ok = parseCliArgs([
      "--model",
      "deepseek-chat",
      "--base-url",
      "https://api.deepseek.com/v1",
      "--api-key-env",
      "DEEPSEEK_API_KEY",
      "--presentations",
      "instructions_descriptions,slot_list_only",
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
      expect(ok.bases).toEqual(["instructions_descriptions", "slot_list_only"]);
      expect(ok.snippetMode).toBe("without");
      expect(ok.repeat).toBe(2);
      expect(ok.concurrency).toBe(6);
      expect(ok.json).toBe(true);
      expect(ok.split).toBe("dev");
    }
    const holdout = parseCliArgs(["--model", "x", "--split", "holdout"]);
    expect("error" in holdout ? holdout.error : holdout.split).toBe("holdout");
    expect("error" in parseCliArgs(["--model", "x", "--split", "test"])).toBe(true);
  });
});
