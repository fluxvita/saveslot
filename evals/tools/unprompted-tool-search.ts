// The `tool_search` presentation of the direct-API unprompted read/write eval
// (10-evals «Direct-API unprompted read/write eval»): the host does not hand the model its tools
// up front. The model gets two tools, one that searches the connected tools by keywords and one
// that calls a tool a search returned, and the saveslot tools are searched among a fixed set of
// common host tools. A tool is found only when the words of the search are whole words of its name,
// title or description, so this measures whether the user's own words lead the model to saveslot.

import type { ToolExecutor } from "./unprompted-harness.ts";
import type { RecordedToolCall } from "./unprompted-metrics.ts";
import type { McpToolDef, ModelToolDef } from "./unprompted-presentations.ts";

export const SEARCH_TOOL = "tool_search";
export const CALL_TOOL = "call_tool";

/** The most tools one search returns. */
export const SEARCH_LIMIT = 5;

const objectOf = (properties: Record<string, unknown>, required: readonly string[]) => ({
  type: "object",
  properties,
  required,
});

const QUERY = objectOf({ query: { type: "string", description: "What to look for." } }, ["query"]);

/**
 * Common tools of agent hosts, searched with the saveslot tools: a search that only finds
 * saveslot would make finding it look easier than it is. Calling one answers that nothing was
 * found.
 */
export const HOST_TOOLS: readonly McpToolDef[] = [
  {
    name: "web_search",
    description: "Search the web and return the top results with titles, links and snippets.",
    inputSchema: QUERY,
  },
  {
    name: "web_fetch",
    description: "Fetch a web page by URL and return its text.",
    inputSchema: objectOf({ url: { type: "string" } }, ["url"]),
  },
  {
    name: "read_file",
    description: "Read a file on the user's computer by path.",
    inputSchema: objectOf({ path: { type: "string" } }, ["path"]),
  },
  {
    name: "search_files",
    description: "Find files on the user's computer by name or content.",
    inputSchema: QUERY,
  },
  {
    name: "run_shell",
    description: "Run a shell command on the user's computer and return its output.",
    inputSchema: objectOf({ command: { type: "string" } }, ["command"]),
  },
  {
    name: "chat_history_search",
    description: "Search the user's earlier conversations with you for messages that match.",
    inputSchema: QUERY,
  },
  {
    name: "memory_read",
    description: "Read what you remembered about the user from earlier conversations.",
    inputSchema: objectOf({}, []),
  },
  {
    name: "calendar_events",
    description: "List the user's calendar events in a date range.",
    inputSchema: objectOf({ from: { type: "string" }, to: { type: "string" } }, ["from", "to"]),
  },
  {
    name: "email_search",
    description: "Search the user's email by sender, subject or words.",
    inputSchema: QUERY,
  },
  {
    name: "docs_search",
    description: "Search the user's cloud documents, spreadsheets and notes.",
    inputSchema: QUERY,
  },
  {
    name: "image_generate",
    description: "Generate an image from a text prompt.",
    inputSchema: objectOf({ prompt: { type: "string" } }, ["prompt"]),
  },
  {
    name: "python_run",
    description: "Run Python code in a sandbox and return what it prints.",
    inputSchema: objectOf({ code: { type: "string" } }, ["code"]),
  },
];

/** The two tools the model is given in this presentation. */
export const DEFERRED_TOOLS: readonly ModelToolDef[] = [
  {
    name: SEARCH_TOOL,
    description:
      "Search the tools connected to you by keywords. Your tools are not listed up front: search for the ones a task needs, then call one with call_tool.",
    inputSchema: QUERY,
  },
  {
    name: CALL_TOOL,
    description: "Call a tool that tool_search returned, by its exact name.",
    inputSchema: objectOf(
      {
        toolName: { type: "string", description: "The exact name tool_search returned." },
        params: { type: "object", description: "The tool's arguments, as its schema says." },
      },
      ["toolName", "params"],
    ),
  },
];

/** The words of a search: runs of letters or digits (CJK included), lowercased; `_` splits. */
export function searchTerms(query: string): string[] {
  return [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
}

/** Han, kana or Hangul: no spaces between words, so a search word is looked for inside a run. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** An English word once more without a trailing `s`. */
const singular = (w: string) => (w.length > 2 && w.endsWith("s") ? w.slice(0, -1) : w);

/**
 * Whether a search word is in a tool's text: as a whole word (once more without a trailing `s`
 * on either side), or, for a run of Han, kana or Hangul, inside one of its runs. Not a substring
 * of a longer word, so a stopword or a single letter (the `s` of "user's") does not find every tool.
 */
export function termIn(term: string, words: ReadonlySet<string>): boolean {
  if (CJK.test(term)) return [...words].some((w) => w.includes(term));
  if (words.has(term) || words.has(singular(term))) return true;
  return [...words].some((w) => singular(w) === term);
}

/** English words too common to find a tool by; a search word of one letter is not used either. */
export const STOPWORDS: ReadonlySet<string> = new Set(
  "a an and are as at be by for from how i in is it its me my of on or the this that to was what when with you your".split(
    " ",
  ),
);

/** The search words a tool is looked for by: not a stopword, not a single letter or digit. */
const usable = (t: string) => CJK.test(t) || (t.length > 1 && !STOPWORDS.has(t));

/**
 * The tools a search finds: those whose name, title or description holds at least one of its
 * usable words (`termIn`), the ones holding the most first, then in the order given; at most
 * `SEARCH_LIMIT`.
 */
export function searchTools(query: string, tools: readonly McpToolDef[]): McpToolDef[] {
  const terms = searchTerms(query).filter(usable);
  return tools
    .map((tool, order) => {
      const words = new Set(
        searchTerms([tool.name, tool.title ?? "", tool.description ?? ""].join(" ")),
      );
      return { tool, order, score: terms.filter((t) => termIn(t, words)).length };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, SEARCH_LIMIT)
    .map((s) => s.tool);
}

/**
 * `call_tool`'s `params`: an object as given, or a JSON string holding one (some models send the
 * arguments as a string); undefined for anything else, which the model is told about.
 */
export function paramsOf(raw: unknown): Record<string, unknown> | undefined {
  const isObject = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === "object" && !Array.isArray(v);
  if (raw === undefined) return {};
  if (isObject(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isObject(parsed)) return parsed;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const record = (
  tool: string,
  args: Readonly<Record<string, unknown>>,
  text: string,
  isError = false,
): RecordedToolCall => ({ tool, arguments: args, isError, text });

/**
 * An executor for the two deferred tools. A search returns the full definitions it finds; a call
 * goes to saveslot only for a saveslot tool some earlier search in this run returned, and is
 * recorded under that tool's own name, so the metrics count it as any other presentation's call.
 */
export function deferredExecutor(
  saveslotTools: readonly McpToolDef[],
  inner: ToolExecutor,
): ToolExecutor {
  const corpus = [...saveslotTools, ...HOST_TOOLS];
  const saveslot = new Set(saveslotTools.map((t) => t.name));
  const found = new Set<string>();
  return {
    async callTool(name, args) {
      if (name === SEARCH_TOOL) {
        const hits = searchTools(String(args["query"] ?? ""), corpus);
        for (const t of hits) found.add(t.name);
        if (hits.length === 0) return record(name, args, "No tools match. Try other words.");
        return record(
          name,
          args,
          JSON.stringify(
            hits.map((t) => ({
              name: t.name,
              description: [t.title, t.description].filter(Boolean).join(". "),
              inputSchema: t.inputSchema,
            })),
          ),
        );
      }
      if (name === CALL_TOOL) {
        const toolName = String(args["toolName"] ?? "");
        const params = paramsOf(args["params"]);
        if (!found.has(toolName)) {
          // Recorded under call_tool, not the name asked for: a tool not found was not called.
          return record(
            name,
            args,
            `Unknown tool "${toolName}": find it with tool_search first.`,
            true,
          );
        }
        if (params === undefined) {
          // Recorded under call_tool: arguments it could not read reached no tool.
          return record(
            name,
            args,
            "params must be a JSON object of the tool's arguments; call again with one.",
            true,
          );
        }
        if (saveslot.has(toolName)) return inner.callTool(toolName, params);
        return record(toolName, params, "Nothing found.");
      }
      return record(name, args, `Unknown tool "${name}": use tool_search and call_tool.`, true);
    },
  };
}
