// The cases the browser tests render (../src/guarantees.browser.test.ts): every block type of the
// catalog, from its example, with a Spec and an evaluation whose user content is hostile. Every
// string a user or an Agent wrote, the block and parameter IDs and the column names included,
// carries MARK, so the test can tell user content wherever it lands in the page.

import { ChartBlock, ENTRIES } from "@fluxvita/saveslot-artifact";

/** In every piece of user content: lower case, as IDs and column names take it. */
export const MARK = "pwn";

/** Hostile texts, each carrying MARK, put into every text a Spec or a result holds. */
export const HOSTILE: readonly string[] = [
  `<script>window.__pwned = 1</script>${MARK}`,
  `<img src=x onerror="window.__pwned = 1">${MARK}`,
  `javascript:window.__pwned=1//${MARK}`,
  `[${MARK}](javascript:alert(1)) **${MARK}** https://${MARK}.example`,
  `${MARK}\u0000\u0007‮⁦ control`,
  `${MARK} ${"x".repeat(5_000)}`,
];

const DATE_LIKE = /(^|_)(day|date|at|on|start|end|start_on|end_on|week|month)$/;
const BOOLEAN_LIKE = /^(ok|done_flag)$/;
const NUMBER_LIKE = /(total|done|target|count|value|amount|n|sum|avg|min|max|score)$/;

type Obj = Record<string, unknown>;

/** The columns an example block reads, by query. */
function columnsOf(block: Obj): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (query: unknown, column: unknown) => {
    if (typeof query !== "string" || typeof column !== "string") return;
    const set = out.get(query) ?? new Set<string>();
    set.add(column);
    out.set(query, set);
  };
  const walk = (v: unknown, query: unknown) => {
    if (Array.isArray(v)) for (const x of v) walk(x, query);
    else if (typeof v === "object" && v !== null) {
      const o = v as Obj;
      const q = o["query"] ?? query;
      for (const [k, x] of Object.entries(o)) {
        if ((k === "column" || k.endsWith("_column") || k === "x") && typeof x === "string")
          add(q, x);
        else if (k === "y" && Array.isArray(x))
          for (const c of x) typeof c === "string" ? add(q, c) : walk(c, q);
        else walk(x, q);
      }
    } else if (typeof v === "string") {
      for (const m of v.matchAll(/\{\{(\w+)\.(\w+)\}\}/g)) add(m[1], m[2]);
    }
  };
  walk(block, undefined);
  if (typeof block["query"] === "string" && !out.has(block["query"]))
    out.set(block["query"], new Set());
  for (const q of (block["based_on"] as unknown[] | undefined) ?? [])
    if (typeof q === "string" && !out.has(q)) out.set(q, new Set());
  return out;
}

/** Renames an identifier so that it carries MARK, keeping it an identifier. */
const marked = (id: string) => `${MARK}_${id}`;

/** Every text of a block made hostile, its query, column and block IDs marked. */
function hostileBlock(block: Obj, n: number): Obj {
  const text = (i: number) => HOSTILE[(n + i) % HOSTILE.length] as string;
  let i = 0;
  const walk = (v: unknown, key: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (typeof v === "object" && v !== null)
      return Object.fromEntries(Object.entries(v as Obj).map(([k, x]) => [k, walk(x, k)]));
    if (typeof v !== "string") return v;
    if (
      key === "id" ||
      key === "query" ||
      key === "column" ||
      key.endsWith("_column") ||
      key === "x"
    )
      return marked(v);
    if (key === "y" || key === "based_on") return marked(v);
    if (key === "type" || key === "kind" || key === "tone" || key === "width" || key === "format")
      return v;
    // A text: hostile, its {{query.column}} references kept and marked.
    const refs = [...v.matchAll(/\{\{(\w+)\.(\w+)\}\}/g)].map(
      (m) => `{{${marked(m[1] as string)}.${marked(m[2] as string)}}}`,
    );
    return `${text(i++)} ${refs.join(" ")}`;
  };
  // Every block has a title and a note (both common to all blocks), so each shows user content.
  return walk({ title: "", note: "", ...block }, "") as Obj;
}

/** A result's cells: dates for date-like columns, numbers for number-like ones, hostile text else. */
function rowsFor(columns: readonly string[], count: number): { columns: Obj[]; rows: unknown[][] } {
  const typeOf = (c: string) =>
    BOOLEAN_LIKE.test(c)
      ? "boolean"
      : DATE_LIKE.test(c)
        ? "date"
        : NUMBER_LIKE.test(c)
          ? "decimal"
          : "text";
  return {
    columns: columns.map((c) => ({ name: marked(c), type: typeOf(c) })),
    rows: Array.from({ length: count }, (_, r) => r).map((r) =>
      columns.map((c) =>
        typeOf(c) === "boolean"
          ? [true, false, null][r % 3]
          : typeOf(c) === "text" && r === 2 && count > 1
            ? null
            : typeOf(c) === "date"
              ? `2026-12-${String(10 + r).padStart(2, "0")}`
              : typeOf(c) === "decimal"
                ? String(10 * (r + 1))
                : HOSTILE[r % HOSTILE.length],
      ),
    ),
  };
}

/** Every chart kind the Spec takes (12-artifacts/02-blocks), from the schema. */
export const CHART_KINDS: readonly string[] = ChartBlock.shape.kind.options;
/** The kinds drawn in the DOM; ECharts draws every other one, on a canvas. */
const NATIVE_KINDS = new Set(["hbar"]);
export const ECHARTS_KINDS = CHART_KINDS.filter((k) => !NATIVE_KINDS.has(k));

/** One chart block a kind besides the catalog's line, over a category column (hostile labels) or numbers for scatter. */
function chartBlocks(): Obj[] {
  const table: Obj = {
    id: "facts",
    type: "table",
    query: "by_category",
    // A null text cell (the third row) and a boolean column: values every locale words.
    columns: [{ column: "category" }, { column: "total" }, { column: "ok" }],
  };
  return [
    table,
    ...CHART_KINDS.filter((k) => k !== "line").map((kind) => ({
      id: `chart_${kind}`,
      type: "chart",
      title: kind,
      query: kind === "scatter" ? "points" : "by_category",
      kind,
      x: kind === "scatter" ? "n" : "category",
      y: [{ column: "total", label: "Total" }],
    })),
  ];
}

/** One Spec with every block type of the catalog and every chart kind, and its evaluation, hostile throughout. */
export function hostileArtifact(): { spec: Obj; evaluation: Obj } {
  const blocks: Obj[] = [];
  const queries = new Map<string, Set<string>>();
  // A query a scalar block or a {{query.column}} reads gives one row; the others give three.
  const scalar = new Set<string>();
  const examples = [
    ...Object.values(ENTRIES).map((e) => ({
      block: e.example as Obj,
      scalar: e.shape === "scalar",
    })),
    ...chartBlocks().map((block) => ({ block, scalar: false })),
  ];
  examples.forEach(({ block: example, scalar: isScalar }, n) => {
    blocks.push(hostileBlock(example, n));
    for (const [q, cols] of columnsOf(example)) {
      const set = queries.get(q) ?? new Set<string>();
      for (const c of cols) set.add(c);
      queries.set(q, set);
    }
    if (isScalar && typeof example["query"] === "string") scalar.add(example["query"]);
    for (const v of JSON.stringify(example).matchAll(/\{\{(\w+)\.\w+\}\}/g))
      scalar.add(v[1] as string);
  });
  const spec: Obj = {
    spec_version: 1,
    title: HOSTILE[0],
    description: HOSTILE[1],
    params: {
      [marked("period")]: {
        kind: "date_range",
        label: HOSTILE[2],
        default: "last_30_days",
        presets: ["last_7_days"],
        custom: true,
      },
      [marked("who")]: {
        kind: "choice",
        label: HOSTILE[3],
        default: marked("me"),
        options: [
          { value: marked("me"), label: HOSTILE[4] },
          { value: marked("all"), label: HOSTILE[5] },
        ],
      },
    },
    queries: Object.fromEntries([...queries.keys()].map((q) => [marked(q), { sql: "SELECT 1" }])),
    blocks,
  };
  const evaluation: Obj = {
    artifact: "ar_0000000000000001",
    rev: 1,
    at: "2026-12-18T06:00:00Z",
    params: {},
    sv: 1,
    etag: '"1"',
    queries: Object.fromEntries(
      [...queries.entries()].map(([q, cols]) => [
        marked(q),
        {
          status: "ok",
          ...rowsFor([...cols], scalar.has(q) ? 1 : 3),
          marks_summary: {
            disputed: 1,
            awaiting: 0,
            flagged: 0,
            premise_changed: 0,
            items: [marked("pi_1")],
          },
          linked: [
            {
              table: "watch.steps",
              default_window_hours: 720,
              range: { from: "2026-11-18T06:00:00.000Z", to: "2026-12-18T06:00:00.000Z" },
              filtered: [{ reason: "provider-only reason" }],
            },
          ],
        },
      ]),
    ),
  };
  return { spec, evaluation };
}
