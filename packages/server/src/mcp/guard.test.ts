// What MCP's text can suggest, held to what the tools take, for every tool at once (#1145): a tool
// it names is one of this version's; a parameter a refusal for size or a page's closing line names
// is one its tool takes, and so is every parameter of the operation a refusal is named back to;
// and every tool's result over the result budget has a way on (05 §3
// «Result budget»): a page, a shortened receipt, or a refusal that says how to ask for less or
// where to read it whole. The per-tool tests check the words; this checks that no tool is left
// out. Fictional data.

import { readdirSync, readFileSync } from "node:fs";
import { blockCatalog } from "@fluxvita/saveslot-service";
import { describe, expect, it } from "vitest";
import { BUDGET, budgetFor, sizeOfText } from "./budget.ts";
import type { ToolName } from "./names.ts";
import { renderError, renderResult } from "./render.ts";
import { SAMPLES } from "./samples.fixture.ts";
import { TOOLS } from "./tools.ts";

type R = Record<string, unknown>;

const NAMES: ReadonlySet<string> = new Set(TOOLS.map((t) => t.name));
const paramsOf = (tool: ToolName): ReadonlySet<string> =>
  new Set(Object.keys(TOOLS.find((t) => t.name === tool)?.params ?? {}));

const json = (file: string) =>
  JSON.parse(readFileSync(new URL(`./${file}.samples.json`, import.meta.url), "utf8")) as Record<
    string,
    { result: R }
  >;
const reads = json("reads");
const receipts = json("receipts");
const drafts = json("schema-drafts");
const res = (x: { result: R } | undefined): R => {
  if (x === undefined) throw new Error("no such sample");
  return x.result;
};

const AR = "ar_8VEZWJ3J7BMKMXTV";
const SUMMARY = { id: AR, slot: "sl_8VEZWJ3J7BMKMXTV", title: "Spending by day", rev: 2 };

/**
 * A result of each tool, as the service gives it. The samples' own `tool` is the renderer they
 * were taken for (a catalog's table under `slot_list`): here each is under the tool that gives it.
 */
const CASES: readonly [ToolName, R][] = [
  ["slot_list", res(SAMPLES["catalog_list"])],
  ["slot_describe", res(SAMPLES["catalog_table"])],
  ["slot_definition", res(SAMPLES["catalog_schema"])],
  ["record_read", res(SAMPLES["query"])],
  ["record_sql", res(reads["sql"])],
  ["record_lookup", res(reads["lookup-answered"])],
  ["history_show", res(SAMPLES["history"])],
  ["history_as_of", res(SAMPLES["history_asof"])],
  ["history_changes", res(reads["history-changes-event"])],
  ["source_find", res(reads["sources-list"])],
  ["source_get", res(reads["sources-get"])],
  ["deletion_preview", res(reads["sources-deletion-preview"])],
  ["pending_list", res(SAMPLES["pending_list"])],
  ["pending_show", res(SAMPLES["pending_detail"])],
  ["record_write", res(SAMPLES["write_insert"])],
  ["record_undo", res(receipts["write-undo-skipped"])],
  ["record_upsert", res(receipts["write-by-key-created-unchanged"])],
  ["pending_resolve", res(SAMPLES["resolve"])],
  ["slot_create", res(drafts["schema-draft-created"])],
  ["slot_change", res(drafts["schema-draft-change-applied"])],
  ["deletion_apply", res(receipts["delete-receipt"])],
  ["channel_list", res(SAMPLES["channels_list"])],
  ["channel_tables", res(SAMPLES["channels_tables"])],
  ["artifact_blocks", blockCatalog() as unknown as R],
  ["artifact_list", { artifacts: [SUMMARY, { ...SUMMARY, id: "ar_9VEZWJ3J7BMKMXTV" }] }],
  [
    "artifact_get",
    {
      artifact: SUMMARY,
      spec: { spec_version: 1, title: "Spending by day", queries: {}, blocks: [] },
      revisions: [{ rev: 2, rev_token: "2.0", at: "2026-12-01T10:00:00.000Z" }],
    },
  ],
  ["artifact_create", { artifact: SUMMARY, rev: 1 }],
  ["artifact_update", { artifact: SUMMARY, rev: 2 }],
  ["artifact_delete", { artifact: SUMMARY, revisions: 2 }],
  ["skill_read", { id: "saveslot", text: "How to use saveslot." }],
];

/**
 * What a tool's result over the budget comes to (05 §3 «Result budget»):
 * - `page`: the first entries that fit, and the next page;
 * - `shortened`: a receipt (the operation has taken effect) or a list to pick from, cut to fit;
 * - `narrow`: refused, with the parameters that ask for less;
 * - `whole`: refused, with where to read it whole (a document or record with nothing to leave out);
 * - a reason it cannot come to be over the budget.
 */
type WayOn = "page" | "shortened" | "narrow" | "whole" | { readonly never: string };

const WAY_ON: Readonly<Record<ToolName, WayOn>> = {
  slot_list: "page",
  slot_describe: "narrow",
  slot_definition: "whole",
  record_read: "page",
  record_sql: "page",
  record_lookup: "page",
  history_show: "page",
  history_as_of: "page",
  history_changes: "page",
  source_find: "page",
  source_get: "whole",
  // A preview has no page in this version: fewer sources at a time.
  deletion_preview: "narrow",
  pending_list: "page",
  pending_show: "whole",
  record_write: "shortened",
  record_undo: "shortened",
  record_upsert: "shortened",
  pending_resolve: "shortened",
  slot_create: "shortened",
  slot_change: "shortened",
  deletion_apply: "shortened",
  channel_list: "shortened",
  channel_tables: "shortened",
  artifact_blocks: "narrow",
  artifact_list: "page",
  artifact_get: "whole",
  artifact_create: {
    never:
      "the summary (a title of at most 60 characters) and a warning for at most each of a Spec's 8 queries and 24 blocks",
  },
  artifact_update: { never: "as artifact_create" },
  artifact_delete: { never: "the summary and a count of revisions" },
  skill_read: { never: "saveslot's own text, each skill well within the budget" },
};

/**
 * Where the code does not yet do what WAY_ON says, by the issue that fixes it, and what it does
 * instead. Debt: the fix takes its tool out of this list (the case below fails until it does), and
 * nothing is added to it.
 */
const NOT_YET: Readonly<Partial<Record<ToolName, string>>> = {
  slot_definition: "#1137: refused naming slot_describe, not where to read the document whole",
  source_get: "#1141: refused with nothing to do",
  pending_show: "#1142: refused with nothing to do",
  channel_list: "#1143: refused with nothing to do, not shortened",
  channel_tables: "#1143: refused with nothing to do, not shortened",
};

/** The list a page is cut from, by its name in the result; a lookup's rows inside `rows`. */
const LISTS = ["rows", "changes", "entries", "items", "sources", "slots", "artifacts"] as const;

/** The result with its list made `times` as long, and that list's length. */
function longer(r: R, times: number): { r: R; n: number } | undefined {
  for (const k of LISTS) {
    const v = r[k];
    const inner = typeof v === "object" && v !== null && !Array.isArray(v) ? (v as R)["rows"] : v;
    if (!Array.isArray(inner) || inner.length === 0) continue;
    const many = Array.from({ length: times }, () => inner).flat();
    const total = typeof r["total"] === "number" ? { total: many.length } : {};
    return {
      r: { ...r, ...total, [k]: inner === v ? many : { ...(v as R), rows: many } },
      n: many.length,
    };
  }
  return undefined;
}

/** A refusal for size, as the error the budget throws. */
const refusal = (e: unknown): R | undefined => {
  const x = e as { code?: unknown; detail?: R };
  return x.code === "too_large" ? { code: "too_large", ...x.detail } : undefined;
};

/** What the tool's result comes to when even a little of it is over the budget. */
function overBudget(tool: ToolName, r: R): { kind: "shortened" } | { kind: "refused"; error: R } {
  const b = budgetFor(tool, 1, tool === "deletion_preview" ? "deletion_preview" : undefined);
  try {
    if (b.fit(r) !== undefined) throw new Error(`${tool}: a page of one byte`);
    b.finish(r);
    return { kind: "shortened" };
  } catch (e) {
    const error = refusal(e);
    if (error === undefined) throw e;
    return { kind: "refused", error };
  }
}

/** The names a text writes as parameters: `(fields)`, `(from, to)`, `(expand_sources: false)`. */
const paramsIn = (text: string): string[] =>
  [...text.matchAll(/\(([a-z_]+(?:: [a-z]+)?(?:, [a-z_]+)*)\)/g)].flatMap((m) =>
    (m[1] ?? "").split(", ").map((p) => p.replace(/: [a-z]+$/, "")),
  );

/** The tool names a text writes, outside the untrusted boundary. */
const toolsIn = (text: string): string[] =>
  text
    .replace(/<untrusted-data-([0-9a-fN]+)>[\s\S]*?<\/untrusted-data-\1>/g, "")
    .match(/\b(slot|record|history|source|pending|deletion|channel|artifact|skill)_[a-z_]+\b/g) ??
  [];

/** The line of a text that says how to ask for less: a refusal's, or a page's end. */
const narrowLine = (text: string): string | undefined =>
  text
    .split("\n")
    .find((l) => l.startsWith("To read less:") || l.includes("; or narrow the request ("));

describe("every tool", () => {
  it("has a case here and a way on over the budget", () => {
    expect(new Set(CASES.map(([t]) => t))).toEqual(NAMES);
    expect(new Set(Object.keys(WAY_ON))).toEqual(NAMES);
  });

  it.each(CASES)("%s: over the budget, the way on 05 §3 gives it", (tool, r) => {
    const way = WAY_ON[tool];
    const got = overBudget(tool, r);
    const debt = NOT_YET[tool];
    const refused = got.kind === "refused" ? got.error : undefined;
    const narrow = Array.isArray(refused?.["narrow_by"]) ? refused["narrow_by"] : [];
    const does =
      typeof way === "object"
        ? true
        : way === "page"
          ? (() => {
              // As many entries as fit in a budget that holds the sample whole, with room for the
              // next page's handle and the page's end: some, not all, and the next page.
              const many = longer(r, 60);
              if (many === undefined) return false;
              const room = sizeOfText(renderResult(tool, r)) + 2_000;
              const keep = budgetFor(tool, Math.min(room, BUDGET)).fit(many.r);
              return typeof keep === "number" && keep >= 1 && keep < many.n;
            })()
          : way === "shortened"
            ? got.kind === "shortened"
            : way === "narrow"
              ? narrow.length > 0
              : refused !== undefined && narrow.length === 0 && refused["read_whole"] !== undefined;
    if (debt !== undefined) {
      expect(does, `${tool} does as 05 §3 says now: take it out of NOT_YET (${debt})`).toBe(false);
    } else {
      expect(does, `${tool}: ${JSON.stringify(way)}, got ${JSON.stringify(got)}`).toBe(true);
    }
  });

  it.each(CASES)("%s: a refusal for size names only what the tool takes", (tool, r) => {
    const got = overBudget(tool, r);
    if (got.kind !== "refused") return;
    const line = narrowLine(renderError(got.error));
    if (line === undefined) return;
    const takes = paramsOf(tool);
    for (const p of paramsIn(line)) expect(takes, `${tool}: ${line}`).toContain(p);
    for (const t of toolsIn(line)) expect(NAMES, `${tool}: ${line}`).toContain(t);
  });

  it.each(CASES.filter(([t]) => WAY_ON[t] === "page"))(
    "%s: a page's end names only what the tool takes",
    (tool, r) => {
      const many = longer(r, 60);
      if (many === undefined) throw new Error(`${tool}: no list`);
      const b = budgetFor(tool, Math.min(sizeOfText(renderResult(tool, r)) + 2_000, BUDGET));
      b.fit(many.r);
      const kept = longer(r, 1);
      const page = b.finish({ ...(kept?.r ?? r), next_cursor: `cur_abc.${"A".repeat(43)}` });
      const line = narrowLine(renderResult(tool, page));
      if (line === undefined) return;
      const takes = paramsOf(tool);
      for (const p of paramsIn(line)) expect(takes, `${tool}: ${line}`).toContain(p);
      for (const t of toolsIn(line)) expect(NAMES, `${tool}: ${line}`).toContain(t);
    },
  );
});

/** Every path in a value: `as_of`, `as_of/read`. */
const pathsIn = (v: unknown, at = ""): string[] =>
  typeof v === "object" && v !== null
    ? Object.entries(v as R).flatMap(([k, x]) => [`${at}${k}`, ...pathsIn(x, `${at}${k}/`)])
    : [];

/** Inside these the path is the caller's data or a document's, not a parameter's name. */
const DATA = /(^|\/)(values|set|key|where|document|spec|patch|evidence|params)\//;

describe("a refusal named back", () => {
  it("names, for every path the operation is given, a parameter the tool takes", () => {
    let seen = 0;
    for (const t of TOOLS) {
      for (const args of t.examples) {
        const c = t.toContract?.(args);
        if (c === undefined) continue;
        for (const p of pathsIn(c.params)) {
          if (DATA.test(p)) continue;
          const back = c.paramOf?.(p) ?? p;
          const head = back.split("/")[0] ?? "";
          seen++;
          // A parameter the tool sets itself (a catalog's level) is never the caller's to fix.
          if ((t.fixed ?? []).includes(head)) continue;
          expect(Object.keys(t.params), `${t.name}: ${p} named back as ${back}`).toContain(head);
        }
      }
    }
    expect(seen).toBeGreaterThan(80);
  });

  it("history_as_of: what a point read from its string names inside it is as_of", () => {
    const as = TOOLS.find((t) => t.name === "history_as_of");
    const c = as?.toContract?.({ table: "ledger.expenses", as_of: "read:rd_1" });
    expect(c?.params["as_of"]).toEqual({ read: "rd_1" });
    for (const p of ["as_of", "as_of/read", "as_of/task"]) expect(c?.paramOf?.(p)).toBe("as_of");
    expect(c?.paramOf?.("table")).toBe("table");
  });
});

describe("the recorded texts", () => {
  // Every golden file: what the renderers give for the samples, refusals included.
  const dir = new URL("./__golden__/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".txt"));

  it("are read (the sweep finds what it is for)", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(toolsIn("then slot_describe; <untrusted-data-N>record_gone</untrusted-data-N>")).toEqual(
      ["slot_describe"],
    );
    expect(paramsIn("(a date range) (from, to) (expand_sources: false)")).toEqual([
      "from",
      "to",
      "expand_sources",
    ]);
  });

  it("name only tools of this version", () => {
    // A reason code in a refusal's head is written in parentheses, like a parameter: not a tool.
    const codes = /^Refused: [a-z_]+ \(([a-z_]+)\)/m;
    for (const f of files) {
      const text = readFileSync(new URL(f, dir), "utf8");
      const code = codes.exec(text)?.[1];
      for (const t of toolsIn(text)) if (t !== code) expect(NAMES, f).toContain(t);
    }
  });
});
