// Page Spec v1 (experiment): what an agent writes to make a page of a slot. Layout and query
// text only, never data values: a page runs its queries when it is opened. The checks here are
// the structural ones; the save also runs every query (ops.ts) before it keeps a page.

export const SPEC_VERSION = 1;
export const MAX_BLOCKS = 24;
export const MAX_QUERIES = 12;

export const FORMATS = [
  "int",
  "decimal",
  "decimal1",
  "money",
  "percent",
  "date",
  "short_date",
  "text",
] as const;
export const TONES = ["good", "warn", "bad", "neutral", "accent"] as const;
export const WIDTHS = ["full", "two_thirds", "half", "third"] as const;
export const CHART_KINDS = ["line", "area", "bar", "stacked_bar", "hbar", "donut"] as const;
export const BLOCK_TYPES = [
  "section",
  "hero",
  "stats",
  "chart",
  "table",
  "cards",
  "timeline",
  "board",
  "calendar",
  "text",
  "callout",
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export interface PageIssue {
  readonly level: "error" | "warning";
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Block = { readonly id: string; readonly type: BlockType } & Readonly<
  Record<string, Json>
>;
export interface PageSpec {
  readonly spec_version: 1;
  readonly title: string;
  readonly summary?: string;
  readonly queries: Readonly<Record<string, { readonly sql: string; readonly note?: string }>>;
  readonly blocks: readonly Block[];
}

const NAME = /^[a-z][a-z0-9_]{0,39}$/;

type Kind =
  | { t: "str"; max: number; required?: true }
  | { t: "col"; required?: true }
  | { t: "cols"; max: number; required?: true }
  | { t: "enum"; values: readonly string[]; required?: true }
  | { t: "int"; min: number; max: number }
  | { t: "bool" }
  | { t: "date" }
  | { t: "tones" }
  | { t: "items"; max: number; fields: Readonly<Record<string, Kind>>; required?: true };

const col = (required?: true): Kind => (required ? { t: "col", required } : { t: "col" });
const str = (max: number, required?: true): Kind =>
  required ? { t: "str", max, required } : { t: "str", max };
const fmt: Kind = { t: "enum", values: FORMATS };
const unit: Kind = { t: "str", max: 8 };

const COMMON: Readonly<Record<string, Kind>> = {
  width: { t: "enum", values: WIDTHS },
  title: str(60),
  caption: str(160),
};

/** Each block type's fields. `query` (which named query it reads) is added for data blocks. */
export const BLOCK_FIELDS: Readonly<Record<BlockType, Readonly<Record<string, Kind>>>> = {
  section: { kicker: str(24), note: str(200) },
  hero: { value: col(true), format: fmt, unit, sentence: str(160) },
  stats: {
    items: {
      t: "items",
      max: 6,
      required: true,
      fields: { value: col(true), label: str(16, true), format: fmt, unit, note: str(40) },
    },
  },
  chart: {
    kind: { t: "enum", values: CHART_KINDS, required: true },
    x: col(true),
    y: { t: "cols", max: 4, required: true },
    series: col(),
    format: fmt,
    unit,
    highlight: { t: "enum", values: ["max", "last", "none"] },
    height: { t: "int", min: 160, max: 520 },
  },
  table: {
    columns: {
      t: "items",
      max: 8,
      required: true,
      fields: {
        col: col(true),
        label: str(20),
        format: fmt,
        tones: { t: "tones" },
        wrap: { t: "bool" },
      },
    },
    limit: { t: "int", min: 1, max: 200 },
  },
  cards: {
    card_title: col(true),
    card_kicker: col(),
    fields: {
      t: "items",
      max: 6,
      fields: { col: col(true), label: str(16, true), format: fmt },
    },
    tag: col(),
    tones: { t: "tones" },
    columns: { t: "int", min: 1, max: 4 },
  },
  timeline: { date: col(true), heading: col(true), body: col(), tag: col(), tones: { t: "tones" } },
  board: {
    group: col(true),
    order: { t: "cols", max: 12 },
    card_title: col(true),
    card_subtitle: col(),
    meta: { t: "cols", max: 3 },
  },
  calendar: {
    date: col(true),
    value: col(true),
    format: fmt,
    unit,
    from: { t: "date" },
    to: { t: "date" },
  },
  text: { body: str(1200, true) },
  callout: { tone: { t: "enum", values: TONES, required: true }, body: str(600, true) },
};

/** The block types that read a query. */
export const DATA_BLOCKS: ReadonlySet<BlockType> = new Set([
  "hero",
  "stats",
  "chart",
  "table",
  "cards",
  "timeline",
  "board",
  "calendar",
]);

const isObj = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x);

function checkField(v: unknown, k: Kind, path: string, issues: PageIssue[], cols: string[]): void {
  const bad = (message: string): void => {
    issues.push({ level: "error", code: "invalid_spec", path, message });
  };
  switch (k.t) {
    case "str":
      if (typeof v !== "string") bad("must be a string");
      else if (v.length > k.max) bad(`at most ${k.max} characters (it has ${v.length})`);
      return;
    case "col":
      if (typeof v !== "string" || v === "") bad("must name a column of the block's query");
      else cols.push(v);
      return;
    case "cols": {
      const xs = typeof v === "string" ? [v] : v;
      if (!Array.isArray(xs) || xs.length === 0 || xs.some((x) => typeof x !== "string")) {
        bad("must be a column name or a list of them");
        return;
      }
      if (xs.length > k.max) bad(`at most ${k.max}`);
      if (path.endsWith(".order")) return; // values of the group column, not columns
      cols.push(...(xs as string[]));
      return;
    }
    case "enum":
      if (typeof v !== "string" || !k.values.includes(v))
        bad(`must be one of ${k.values.join(", ")}`);
      return;
    case "int":
      if (typeof v !== "number" || !Number.isInteger(v) || v < k.min || v > k.max)
        bad(`must be a whole number from ${k.min} to ${k.max}`);
      return;
    case "bool":
      if (typeof v !== "boolean") bad("must be true or false");
      return;
    case "date":
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) bad("must be a date YYYY-MM-DD");
      return;
    case "tones":
      if (!isObj(v) || Object.values(v).some((t) => !TONES.includes(t as never)))
        bad(`must map values to one of ${TONES.join(", ")}`);
      return;
    case "items": {
      if (!Array.isArray(v) || v.length === 0) {
        bad("must be a non-empty list");
        return;
      }
      if (v.length > k.max) bad(`at most ${k.max} items`);
      for (const [i, item] of v.entries())
        checkObject(item, k.fields, `${path}.${i}`, issues, cols);
      return;
    }
  }
}

function checkObject(
  o: unknown,
  fields: Readonly<Record<string, Kind>>,
  path: string,
  issues: PageIssue[],
  cols: string[],
  extra: ReadonlySet<string> = new Set(),
): void {
  if (!isObj(o)) {
    issues.push({ level: "error", code: "invalid_spec", path, message: "must be an object" });
    return;
  }
  for (const [name, k] of Object.entries(fields)) {
    const v = o[name];
    if (v === undefined || v === null) {
      if ("required" in k && k.required)
        issues.push({
          level: "error",
          code: "invalid_spec",
          path: `${path}.${name}`,
          message: "is required",
        });
      continue;
    }
    checkField(v, k, `${path}.${name}`, issues, cols);
  }
  for (const name of Object.keys(o)) {
    if (!Object.hasOwn(fields, name) && !extra.has(name))
      issues.push({
        level: "error",
        code: "invalid_spec",
        path: `${path}.${name}`,
        message: `not a field here; the fields are ${[...Object.keys(fields), ...extra].join(", ")}`,
      });
  }
}

/** What one block reads: its query and the columns it binds. */
export interface BlockUse {
  readonly index: number;
  readonly id: string;
  readonly query?: string;
  readonly columns: readonly string[];
  /** `{{query.column}}` references in text. */
  readonly refs: readonly { readonly query: string; readonly column: string }[];
}

/**
 * The structural check. Gives the issues, and when there are no errors the spec as kept (only
 * known fields) and what each block reads, for the dry run.
 */
export function checkSpec(input: unknown): {
  readonly issues: PageIssue[];
  readonly spec?: PageSpec;
  readonly uses?: readonly BlockUse[];
} {
  const issues: PageIssue[] = [];
  const err = (path: string, message: string, code = "invalid_spec"): void => {
    issues.push({ level: "error", code, path, message });
  };
  if (!isObj(input)) {
    err("", "a page spec is an object");
    return { issues };
  }
  for (const k of Object.keys(input)) {
    if (!["spec_version", "title", "summary", "queries", "blocks"].includes(k))
      err(
        k,
        "not a field of a page spec; the fields are spec_version, title, summary, queries, blocks",
      );
  }
  if (input["spec_version"] !== SPEC_VERSION) err("spec_version", "must be 1");
  const title = input["title"];
  if (typeof title !== "string" || title.trim() === "" || title.length > 40)
    err("title", "a title of 1 to 40 characters is required");
  const summary = input["summary"];
  if (summary !== undefined && (typeof summary !== "string" || summary.length > 200))
    err("summary", "at most 200 characters");

  const queries = input["queries"];
  const names = new Set<string>();
  if (!isObj(queries) || Object.keys(queries).length === 0) {
    err("queries", "at least one named query: {name: {sql}}");
  } else {
    if (Object.keys(queries).length > MAX_QUERIES) err("queries", `at most ${MAX_QUERIES} queries`);
    for (const [name, q] of Object.entries(queries)) {
      names.add(name);
      if (!NAME.test(name))
        err(`queries.${name}`, "a query name is lower-case letters, digits and _");
      if (!isObj(q) || typeof q["sql"] !== "string" || q["sql"].trim() === "") {
        err(`queries.${name}.sql`, "one SELECT statement is required");
        continue;
      }
      if (q["sql"].length > 4000) err(`queries.${name}.sql`, "at most 4000 characters");
      if (q["note"] !== undefined && (typeof q["note"] !== "string" || q["note"].length > 120))
        err(`queries.${name}.note`, "at most 120 characters");
      for (const k of Object.keys(q))
        if (k !== "sql" && k !== "note")
          err(`queries.${name}.${k}`, "a query has sql and note only");
    }
  }

  const blocks = input["blocks"];
  const uses: BlockUse[] = [];
  if (!Array.isArray(blocks) || blocks.length === 0) {
    err("blocks", "at least one block");
  } else {
    if (blocks.length > MAX_BLOCKS)
      err("blocks", `at most ${MAX_BLOCKS} blocks (it has ${blocks.length})`);
    const ids = new Set<string>();
    blocks.forEach((b, i) => {
      const path = `blocks.${i}`;
      if (!isObj(b)) {
        err(path, "a block is an object");
        return;
      }
      const id = b["id"];
      if (typeof id !== "string" || !NAME.test(id))
        err(`${path}.id`, "an id of lower-case letters, digits and _");
      else if (ids.has(id)) err(`${path}.id`, `the id ${id} is used twice`, "duplicate_block_id");
      else ids.add(id);
      const type = b["type"];
      if (!BLOCK_TYPES.includes(type as BlockType)) {
        err(`${path}.type`, `must be one of ${BLOCK_TYPES.join(", ")}`);
        return;
      }
      const t = type as BlockType;
      const cols: string[] = [];
      const data = DATA_BLOCKS.has(t);
      checkObject(
        b,
        { ...COMMON, ...BLOCK_FIELDS[t] },
        path,
        issues,
        cols,
        new Set(data ? ["id", "type", "query"] : ["id", "type"]),
      );
      let query: string | undefined;
      if (data) {
        const q = b["query"];
        if (typeof q !== "string") err(`${path}.query`, "names the query this block reads");
        else if (!names.has(q))
          err(`${path}.query`, `the page has no query named ${q}`, "unknown_query");
        else query = q;
      }
      const refs: { query: string; column: string }[] = [];
      const texts = [b["body"], b["sentence"]].filter((x): x is string => typeof x === "string");
      for (const s of texts) {
        for (const m of s.matchAll(/\{\{\s*(\w+)\.(\w+)\s*\}\}/g)) {
          const [, rq, rc] = m as unknown as [string, string, string];
          if (!names.has(rq))
            err(`${path}`, `{{${rq}.${rc}}}: the page has no query named ${rq}`, "unknown_query");
          else refs.push({ query: rq, column: rc });
        }
      }
      // A hero's sentence also takes {column} of its own query's first row.
      if (t === "hero" && typeof b["sentence"] === "string") {
        for (const m of (b["sentence"] as string).matchAll(/(?<!\{)\{(\w+)\}(?!\})/g))
          cols.push(m[1] as string);
      }
      uses.push({
        index: i,
        id: typeof id === "string" ? id : `#${i}`,
        ...(query !== undefined ? { query } : {}),
        columns: cols,
        refs,
      });
    });
  }
  if (issues.some((x) => x.level === "error")) return { issues };
  return { issues, spec: input as unknown as PageSpec, uses };
}
