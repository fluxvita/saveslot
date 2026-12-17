// The `tool_search` presentation of the direct-API unprompted read/write eval
// (10-evals «Direct-API unprompted read/write eval»): the host does not hand the model its tools
// up front. The model gets two tools, one that searches the connected tools by keywords and one
// that calls a tool a search returned, and the saveslot tools are searched among a fixed set of
// common host tools. A tool is found only when the words of the search are in its name, title or
// description, so this measures whether the user's own words lead the model to saveslot.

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

/**
 * The tools a search finds: those whose name, title or description holds at least one of its
 * words, the ones holding the most first, then in the order given; at most `SEARCH_LIMIT`.
 */
export function searchTools(query: string, tools: readonly McpToolDef[]): McpToolDef[] {
  const terms = searchTerms(query);
  return tools
    .map((tool, order) => {
      const text = [tool.name, tool.title ?? "", tool.description ?? ""].join(" ").toLowerCase();
      return { tool, order, score: terms.filter((t) => text.includes(t)).length };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, SEARCH_LIMIT)
    .map((s) => s.tool);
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
        const raw = args["params"];
        const params =
          raw !== null && typeof raw === "object" && !Array.isArray(raw)
            ? (raw as Record<string, unknown>)
            : {};
        if (!found.has(toolName)) {
          // Recorded under call_tool, not the name asked for: a tool not found was not called.
          return record(
            name,
            args,
            `Unknown tool "${toolName}": find it with tool_search first.`,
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
