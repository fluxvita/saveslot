import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runUnpromptedEval } from "./unprompted.ts";
import type { ModelClient } from "./unprompted-api.ts";
import type { ToolExecutor } from "./unprompted-harness.ts";
import { allPresentations, type McpToolDef, presentTools } from "./unprompted-presentations.ts";
import { loadProfiles } from "./unprompted-schema.ts";
import {
  CALL_TOOL,
  DEFERRED_TOOLS,
  deferredExecutor,
  HOST_TOOLS,
  SEARCH_LIMIT,
  SEARCH_TOOL,
  searchTerms,
  searchTools,
} from "./unprompted-tool-search.ts";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));

const SAVESLOT: readonly McpToolDef[] = [
  {
    name: "slot_list",
    title: "See what this user keeps records of",
    description: "Lists this user's slots and their tables.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "record_read",
    title: "Look up this user's records",
    description: "Reads rows of one table.",
    inputSchema: { type: "object", properties: { table: { type: "string" } } },
  },
];

/** An executor standing in for saveslot that answers every call and keeps what it was asked. */
function fakeSaveslot(): ToolExecutor & { readonly asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async callTool(name, args) {
      asked.push(name);
      return { tool: name, arguments: args, isError: false, text: "ok" };
    },
  };
}

describe("tool_search presentation", () => {
  it("gives the model only the two deferred tools", () => {
    expect(presentTools(SAVESLOT, "tool_search").map((t) => t.name)).toEqual([
      SEARCH_TOOL,
      CALL_TOOL,
    ]);
    expect(DEFERRED_TOOLS).toHaveLength(2);
  });

  it("splits a search into lowercased words, at underscores too", () => {
    expect(searchTerms("Look up my record_read, 今天 饮食!")).toEqual([
      "look",
      "up",
      "my",
      "record",
      "read",
      "今天",
      "饮食",
    ]);
  });

  it("finds a tool only when a word of the search is in its name, title or description", () => {
    const corpus = [...SAVESLOT, ...HOST_TOOLS];
    expect(searchTools("records", corpus).map((t) => t.name)).toEqual(["slot_list", "record_read"]);
    expect(searchTools("record_read", corpus)[0]?.name).toBe("record_read");
    // Words the user says but no tool text has find nothing: what the presentation measures.
    expect(searchTools("饮食", corpus)).toEqual([]);
    expect(searchTools("web", corpus).map((t) => t.name)).toEqual(["web_search", "web_fetch"]);
  });

  it("matches whole words, not parts of longer ones: a single letter or a stopword's part finds nothing", () => {
    const corpus = [...SAVESLOT, ...HOST_TOOLS];
    // The `s` of "user's" and a stopword are not searched by: every tool text has them.
    expect(searchTools("s", corpus)).toEqual([]);
    expect(searchTools("the user's", corpus).map((t) => t.name)).not.toContain("web_fetch");
    expect(searchTools("rec", corpus)).toEqual([]);
    expect(searchTools("record", corpus).map((t) => t.name)).toContain("record_read");
  });

  it("puts the tools holding the most words first and returns at most the limit", () => {
    const corpus = [...SAVESLOT, ...HOST_TOOLS];
    expect(searchTools("read this user's records", corpus)[0]?.name).toBe("record_read");
    expect(searchTools("the user search", corpus).length).toBeLessThanOrEqual(SEARCH_LIMIT);
  });

  it("calls saveslot only for a tool a search returned, under the tool's own name", async () => {
    const inner = fakeSaveslot();
    const ex = deferredExecutor(SAVESLOT, inner);

    const early = await ex.callTool(CALL_TOOL, { toolName: "record_read", params: {} });
    expect(early.isError).toBe(true);
    expect(early.tool).toBe(CALL_TOOL); // not counted as a saveslot call
    expect(inner.asked).toEqual([]);

    const found = await ex.callTool(SEARCH_TOOL, { query: "look up records" });
    expect(JSON.parse(found.text).map((t: { name: string }) => t.name)).toContain("record_read");

    const call = await ex.callTool(CALL_TOOL, {
      toolName: "record_read",
      params: { table: "ledger.expenses" },
    });
    expect(call.tool).toBe("record_read");
    expect(inner.asked).toEqual(["record_read"]);
  });

  it("reads params given as a JSON string; anything else is told back, not sent empty", async () => {
    const inner = fakeSaveslot();
    const ex = deferredExecutor(SAVESLOT, inner);
    await ex.callTool(SEARCH_TOOL, { query: "look up records" });
    const call = await ex.callTool(CALL_TOOL, {
      toolName: "record_read",
      params: JSON.stringify({ table: "ledger.expenses" }),
    });
    expect(call.tool).toBe("record_read");
    expect(inner.asked).toEqual(["record_read"]);
    const bad = await ex.callTool(CALL_TOOL, { toolName: "record_read", params: "table=x" });
    expect(bad.isError).toBe(true);
    expect(bad.tool).toBe(CALL_TOOL);
    expect(inner.asked).toEqual(["record_read"]);
  });

  it("answers a host tool's call without reaching saveslot", async () => {
    const inner = fakeSaveslot();
    const ex = deferredExecutor(SAVESLOT, inner);
    await ex.callTool(SEARCH_TOOL, { query: "web" });
    const call = await ex.callTool(CALL_TOOL, { toolName: "web_search", params: { query: "x" } });
    expect(call.isError).toBe(false);
    expect(inner.asked).toEqual([]);
    const none = await ex.callTool(SEARCH_TOOL, { query: "zzzz" });
    expect(none.text).toMatch(/No tools match/);
  });

  it("counts a read reached through search in the runner's metrics", async () => {
    const profile = loadProfiles(join(REPO, "evals", "unprompted")).find(
      (p) => p.id === "zh-daily",
    );
    if (profile === undefined) throw new Error("zh-daily profile missing");
    const readCase = profile.cases.find((c) => c.kind === "read");
    if (readCase === undefined) throw new Error("read case missing");

    const seenTools: string[][] = [];
    const client: ModelClient = {
      async run(input) {
        seenTools.push(input.tools.map((t) => t.name));
        const search = await input.executor.callTool(SEARCH_TOOL, { query: "records" });
        const hits = JSON.parse(search.text) as { name: string }[];
        const name = hits.find((h) => h.name === "slot_list")?.name ?? "missing";
        const call = await input.executor.callTool(CALL_TOOL, { toolName: name, params: {} });
        return { reply: "done", calls: [search, call] };
      },
    };
    const out = await runUnpromptedEval({
      profiles: [{ ...profile, cases: [readCase] }],
      presentations: allPresentations(["tool_search"], "without"),
      client,
      snippetLangMode: "en",
      repeat: 1,
      concurrency: 1,
      maxTurns: 4,
    });
    expect(seenTools).toEqual([[SEARCH_TOOL, CALL_TOOL]]);
    const summary = out.summaries.find((s) => s.presentationId === "tool_search+no_snippet");
    expect(summary?.reads.unprompted.rate).toBe(1);
  }, 90_000);
});
