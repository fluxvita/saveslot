// Pages (experiment): the three operations behind `saveslot_page_catalog`, `saveslot_page_read`
// and `saveslot_page_write`, and `/v1/pages`.
//
// A page belongs to a slot and is kept in the tenant's storage, beside the kernel's tables, in two
// tables of its own (created on first use, not part of the storage format): the page as it is now
// and every revision. Pages are not events in the log: they hold no user data, only layout and
// query text. A page of a removed slot is not listed or read.
//
// Saving checks the spec (spec.ts) and then runs every query through the kernel's `sql` as the
// caller: a query that is refused, reads another slot, or lacks a column a block binds stops the
// save, and the page stays as it was. Reading a page with `run` runs its queries the same way,
// with the task `page:<id>`, so the reads are recorded as the page's.

import { randomBytes } from "node:crypto";
import { type OpsContext, sql, type TenantStore } from "@fluxvita/saveslot-kernel";
import { ContractError } from "../contract-error.ts";
import {
  BLOCK_FIELDS,
  BLOCK_TYPES,
  type BlockUse,
  CHART_KINDS,
  checkSpec,
  DATA_BLOCKS,
  FORMATS,
  type PageIssue,
  type PageSpec,
  TONES,
  WIDTHS,
} from "./spec.ts";
import { expandTemplate, TEMPLATES, TemplateError } from "./templates.ts";

type Obj = Readonly<Record<string, unknown>>;

const DDL = [
  `CREATE TABLE IF NOT EXISTS page_docs (
  id TEXT COLLATE "C" PRIMARY KEY,
  slot_id TEXT COLLATE "C" NOT NULL,
  title TEXT NOT NULL,
  spec TEXT NOT NULL,
  ver INTEGER NOT NULL,
  template TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT COLLATE "C" NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS page_revisions (
  page_id TEXT COLLATE "C" NOT NULL,
  ver INTEGER NOT NULL,
  title TEXT NOT NULL,
  spec TEXT,
  by_actor TEXT NOT NULL,
  at TEXT COLLATE "C" NOT NULL,
  note TEXT NOT NULL,
  PRIMARY KEY (page_id, ver)
)`,
];

const MAX_PAGES_PER_SLOT = 50;
const RUN_MAX_ROWS = 500;

interface PageRow {
  id: string;
  slot_id: `sl_${string}`;
  title: string;
  spec: string;
  ver: number;
  template: string | null;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
}

const invalid = (param: string, message: string) =>
  new ContractError("invalid_argument", message, { reason: "malformed", param });

async function tablesExist(store: TenantStore): Promise<boolean> {
  const r = await store.read((tx) =>
    tx.query<{ r: string | null }>("SELECT to_regclass('page_revisions')::text AS r"),
  );
  return r.rows[0]?.r != null;
}

/** The slots this call may see, by ID and by name (and name → ID). */
async function visibleSlots(
  store: TenantStore,
  ctx: OpsContext,
): Promise<{ byId: Map<string, string>; byName: Map<string, string> }> {
  const r = await store.read((tx) =>
    tx.query<{ id: string; name: string }>("SELECT id, name FROM slots ORDER BY name"),
  );
  const seen =
    ctx.visibility.kind === "all"
      ? undefined
      : new Set<string>(
          ctx.visibility.slots.filter((s) => s.tables === undefined).map((s) => s.slot),
        );
  const byId = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const s of r.rows) {
    if (seen !== undefined && !seen.has(s.id)) continue;
    byId.set(s.id, s.name);
    byName.set(s.name.toLowerCase(), s.id);
  }
  return { byId, byName };
}

function slotOf(
  slots: { byId: Map<string, string>; byName: Map<string, string> },
  given: unknown,
): string {
  if (typeof given !== "string" || given === "")
    throw invalid("slot", "names the slot of the page");
  const id = slots.byId.has(given) ? given : slots.byName.get(given.toLowerCase());
  if (id === undefined)
    throw new ContractError("not_found", "no such slot in this connection's range", {
      reason: "slot",
      param: "slot",
    });
  return id;
}

function meta(row: PageRow, slots: Map<string, string>) {
  return {
    id: row.id,
    slot: slots.get(row.slot_id) ?? row.slot_id,
    slot_id: row.slot_id,
    title: row.title,
    ver: row.ver,
    ...(row.template !== null ? { template: row.template } : {}),
    created_by: row.created_by,
    created_at: row.created_at,
    updated_by: row.updated_by,
    updated_at: row.updated_at,
  };
}

// --- catalog ------------------------------------------------------------------------------------

/** What an agent needs to write a page: the block types with their fields, and the templates. */
export function pagesCatalog(): Record<string, unknown> {
  const fields = (k: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(k).map(([name, kind]) => {
        const x = kind as Record<string, unknown>;
        const t = x["t"];
        const desc =
          t === "col"
            ? "column of the query"
            : t === "cols"
              ? "column, or list of columns"
              : t === "enum"
                ? (x["values"] as string[]).join(" | ")
                : t === "items"
                  ? fields(x["fields"] as Record<string, unknown>)
                  : t === "str"
                    ? `text ≤ ${x["max"]}`
                    : t === "int"
                      ? `integer ${x["min"]}–${x["max"]}`
                      : t === "tones"
                        ? `{value: ${TONES.join("|")}}`
                        : t;
        return [`${name}${x["required"] ? "" : "?"}`, desc];
      }),
    );
  return {
    how: [
      "Easiest: saveslot_page_write {op: 'create', slot, template, bind} — pick a template below and name the table and fields (from saveslot_catalog). The page is checked and its queries run before it is kept.",
      "Or write a spec yourself: {spec_version: 1, title, summary?, queries: {name: {sql, note?}}, blocks: [...]}. Each query is one read-only SELECT on this slot's tables, as saveslot_sql takes it (saveslot_today() for today, and saveslot_today() - 30 for 30 days ago; no NOW(), no INTERVAL). Try a query with saveslot_sql first if unsure. Pages hold no values: queries run when the page is opened.",
      "Every block has id (a-z0-9_), type, and optionally width (full | two_thirds | half | third), title, caption. Data blocks name the query they read in `query`, and their column fields name columns of that query's result.",
      "Numbers in text: write {{query.column}} (first row) in text bodies and in a hero's sentence, never a number you computed yourself. A hero's sentence also takes {column} of its own query.",
      "To change a page: saveslot_page_write {op: 'update', id, ver, ...} with set_blocks (add or replace by id), remove_blocks, set_queries, remove_queries, title, or a whole spec.",
    ],
    templates: TEMPLATES,
    blocks: Object.fromEntries(
      BLOCK_TYPES.map((t) => [
        t,
        {
          ...(DATA_BLOCKS.has(t) ? { query: "name of a query of the page" } : {}),
          ...fields(BLOCK_FIELDS[t] as never),
        },
      ]),
    ),
    formats: FORMATS,
    chart_kinds: CHART_KINDS,
    widths: WIDTHS,
    limits: { blocks: 24, queries: 12, pages_per_slot: MAX_PAGES_PER_SLOT },
  };
}

// --- running queries ----------------------------------------------------------------------------

interface QueryRun {
  readonly name: string;
  readonly columns?: string[];
  readonly rows?: unknown[][];
  readonly error?: { code: string; message: string; detail?: unknown };
  readonly slots?: string[];
}

async function runQueries(
  store: TenantStore,
  ctx: OpsContext,
  spec: PageSpec,
  task: string,
  maxRows: number,
): Promise<QueryRun[]> {
  const out: QueryRun[] = [];
  const c: OpsContext = { ...ctx, task };
  for (const [name, q] of Object.entries(spec.queries)) {
    try {
      const r = await sql(store, c, { sql: q.sql, max_rows: maxRows });
      out.push({
        name,
        columns: r.columns.map((x) => x.name),
        rows: r.rows.map((row) => [...row]),
        slots: Object.keys(r.sv),
      });
    } catch (e) {
      const err = e as { code?: unknown; message?: unknown; detail?: unknown };
      out.push({
        name,
        error: {
          code: typeof err.code === "string" ? err.code : "internal",
          message: typeof err.message === "string" ? err.message : "the query failed",
          ...(err.detail !== undefined ? { detail: err.detail } : {}),
        },
      });
    }
  }
  return out;
}

/** The dry run of a save: every query runs, reads this slot only, and has the bound columns. */
async function dryRun(
  store: TenantStore,
  ctx: OpsContext,
  spec: PageSpec,
  uses: readonly BlockUse[],
  slotName: string,
): Promise<{ issues: PageIssue[]; runs: QueryRun[] }> {
  const issues: PageIssue[] = [];
  const runs = await runQueries(store, ctx, spec, "page:check", 50);
  const byName = new Map(runs.map((r) => [r.name, r]));
  for (const r of runs) {
    const path = `queries.${r.name}`;
    if (r.error !== undefined) {
      issues.push({
        level: "error",
        code: r.error.code,
        path,
        message: `${r.error.message}${r.error.detail !== undefined ? ` ${JSON.stringify(r.error.detail)}` : ""}`,
      });
      continue;
    }
    const others = (r.slots ?? []).filter((s) => s.toLowerCase() !== slotName.toLowerCase());
    if (others.length > 0)
      issues.push({
        level: "error",
        code: "other_slot",
        path,
        message: `a page reads its own slot (${slotName}) only; this query reads ${others.join(", ")}`,
      });
    if ((r.rows ?? []).length === 0)
      issues.push({
        level: "warning",
        code: "empty_result",
        path,
        message: "returns no rows now; its blocks show an empty state until there is data",
      });
  }
  const used = new Set<string>();
  for (const u of uses) {
    if (u.query !== undefined) {
      used.add(u.query);
      const r = byName.get(u.query);
      if (r?.columns !== undefined) {
        for (const c of u.columns) {
          if (!r.columns.includes(c))
            issues.push({
              level: "error",
              code: "unknown_column",
              path: `blocks.${u.index}`,
              message: `block ${u.id} binds ${c}; query ${u.query} returns ${r.columns.join(", ")}`,
            });
        }
      }
    }
    for (const ref of u.refs) {
      used.add(ref.query);
      const r = byName.get(ref.query);
      if (r?.columns !== undefined && !r.columns.includes(ref.column))
        issues.push({
          level: "error",
          code: "unknown_column",
          path: `blocks.${u.index}`,
          message: `{{${ref.query}.${ref.column}}}: query ${ref.query} returns ${r.columns.join(", ")}`,
        });
    }
  }
  for (const name of Object.keys(spec.queries))
    if (!used.has(name))
      issues.push({
        level: "warning",
        code: "unused_query",
        path: `queries.${name}`,
        message: "no block reads this query",
      });
  return { issues, runs };
}

// --- read ---------------------------------------------------------------------------------------

/**
 * `{slot?}`: the pages of the slots this call sees (one slot when given). `{id}`: one page with its
 * spec and revisions; `run: true` also runs its queries and gives their results by name.
 */
export async function pagesRead(
  store: TenantStore,
  ctx: OpsContext,
  params: Obj,
): Promise<unknown> {
  for (const k of Object.keys(params))
    if (!["slot", "id", "run", "task"].includes(k))
      throw invalid(k, "not a parameter of page reads");
  if (params["run"] !== undefined && typeof params["run"] !== "boolean")
    throw invalid("run", "must be true or false");
  if (params["id"] === undefined && params["run"] !== undefined)
    throw invalid("run", "can only be used with a page id");
  const slots = await visibleSlots(store, ctx);
  const slot = params["slot"] !== undefined ? slotOf(slots, params["slot"]) : undefined;
  if (!(await tablesExist(store))) {
    if (params["id"] !== undefined)
      throw new ContractError("not_found", "no such page", { param: "id" });
    return { pages: [] };
  }
  if (params["id"] === undefined) {
    const r = await store.read((tx) =>
      tx.query<PageRow>("SELECT * FROM page_docs ORDER BY updated_at DESC"),
    );
    return {
      pages: r.rows
        .filter((p) => slots.byId.has(p.slot_id) && (slot === undefined || p.slot_id === slot))
        .map((p) => meta(p, slots.byId)),
    };
  }
  const row = await getPage(store, params["id"], slots.byId);
  if (slot !== undefined && row.slot_id !== slot)
    throw new ContractError("not_found", "no such page in this slot", { param: "id" });
  const spec = JSON.parse(row.spec) as PageSpec;
  const revisions = await store.read((tx) =>
    tx.query<{ ver: number; title: string; by_actor: string; at: string; note: string }>(
      "SELECT ver, title, by_actor, at, note FROM page_revisions WHERE page_id = $1 ORDER BY ver DESC LIMIT 20",
      [row.id],
    ),
  );
  const out: Record<string, unknown> = {
    ...meta(row, slots.byId),
    spec,
    revisions: revisions.rows.map((x) => ({
      ver: x.ver,
      title: x.title,
      by: x.by_actor,
      at: x.at,
      note: x.note,
    })),
  };
  if (params["run"] === true) {
    const pageContext: OpsContext = {
      ...ctx,
      visibility: { kind: "scoped", slots: [{ slot: row.slot_id }] },
    };
    const runs = await runQueries(store, pageContext, spec, `page:${row.id}`, RUN_MAX_ROWS);
    out["data"] = Object.fromEntries(
      runs.map((r) => [
        r.name,
        r.error !== undefined ? { error: r.error } : { columns: r.columns, rows: r.rows },
      ]),
    );
    out["ran_at"] = ctx.now;
  }
  return out;
}

async function getPage(
  store: TenantStore,
  id: unknown,
  slots: Map<string, string>,
): Promise<PageRow> {
  if (typeof id !== "string" || id === "") throw invalid("id", "names a page");
  const r = await store.read((tx) =>
    tx.query<PageRow>("SELECT * FROM page_docs WHERE id = $1", [id]),
  );
  const row = r.rows[0];
  if (row === undefined || !slots.has(row.slot_id))
    throw new ContractError("not_found", "no such page in this connection's range", {
      param: "id",
    });
  return row;
}

// --- write --------------------------------------------------------------------------------------

const BLOCK_OPS = ["set_blocks", "remove_blocks", "set_queries", "remove_queries", "move_blocks"];

/** The spec an update gives: a whole spec, or changes to the one there. */
function updatedSpec(old: PageSpec, params: Obj): unknown {
  if (params["spec"] !== undefined) {
    if (BLOCK_OPS.some((k) => params[k] !== undefined))
      throw invalid("spec", "give a whole spec or changes, not both");
    return params["spec"];
  }
  const blocks = [...old.blocks] as Record<string, unknown>[];
  let queries: Record<string, unknown> = { ...old.queries };
  const set = params["set_blocks"];
  if (set !== undefined) {
    if (!Array.isArray(set))
      throw invalid("set_blocks", "a list of blocks, each added or replaced by its id");
    for (const b of set as Record<string, unknown>[]) {
      const at = blocks.findIndex((x) => x["id"] === b?.["id"]);
      if (at >= 0) blocks[at] = b;
      else {
        const after = b?.["after"];
        const { after: _a, ...block } = b ?? {};
        const pos = typeof after === "string" ? blocks.findIndex((x) => x["id"] === after) : -1;
        if (pos >= 0) blocks.splice(pos + 1, 0, block);
        else blocks.push(block);
      }
    }
  }
  const remove = params["remove_blocks"];
  if (remove !== undefined) {
    if (!Array.isArray(remove)) throw invalid("remove_blocks", "a list of block ids");
    for (const id of remove) {
      const at = blocks.findIndex((x) => x["id"] === id);
      if (at < 0) throw invalid("remove_blocks", `the page has no block ${String(id)}`);
      blocks.splice(at, 1);
    }
  }
  const order = params["move_blocks"];
  if (order !== undefined) {
    if (!Array.isArray(order)) throw invalid("move_blocks", "the block ids in their new order");
    const rank = new Map(order.map((id, i) => [id, i]));
    blocks.sort((a, b) => (rank.get(a["id"]) ?? 1e6) - (rank.get(b["id"]) ?? 1e6));
  }
  const sq = params["set_queries"];
  if (sq !== undefined) {
    if (sq === null || typeof sq !== "object" || Array.isArray(sq))
      throw invalid("set_queries", "{name: {sql, note?}}");
    queries = { ...queries, ...sq };
  }
  const rq = params["remove_queries"];
  if (rq !== undefined) {
    if (!Array.isArray(rq)) throw invalid("remove_queries", "a list of query names");
    for (const n of rq) delete queries[String(n)];
  }
  return {
    ...old,
    ...(params["title"] !== undefined ? { title: params["title"] } : {}),
    ...(params["summary"] !== undefined ? { summary: params["summary"] } : {}),
    queries,
    blocks,
  };
}

function refused(issues: readonly PageIssue[]): ContractError {
  const errors = issues.filter((x) => x.level === "error");
  return new ContractError(
    "validation_failed",
    `the page was not saved; fix each problem at its path and send it again: ${errors
      .map((x) => `[${x.path}] ${x.code}: ${x.message}`)
      .join(" | ")}`,
    { issues },
  );
}

/**
 * `{op: "create", slot, template + bind | spec, note?}`, `{op: "update", id, ver, …, note?}`,
 * `{op: "delete", id, ver}`, `{op: "revert", id, ver, to}`.
 */
export async function pagesWrite(
  store: TenantStore,
  ctx: OpsContext,
  params: Obj,
): Promise<unknown> {
  const op = params["op"];
  const allowed: Record<string, string[]> = {
    create: ["slot", "template", "bind", "spec", "note", "dry_run"],
    update: ["id", "ver", "spec", "title", "summary", "note", "dry_run", ...BLOCK_OPS],
    delete: ["id", "ver"],
    revert: ["id", "ver", "to", "note"],
  };
  if (typeof op !== "string" || !Object.hasOwn(allowed, op))
    throw invalid("op", "one of create, update, delete, revert");
  for (const k of Object.keys(params))
    if (k !== "op" && k !== "task" && !allowed[op]?.includes(k))
      throw invalid(k, `not a parameter of ${op}`);
  const slots = await visibleSlots(store, ctx);
  const note = typeof params["note"] === "string" ? params["note"].slice(0, 200) : "";
  const by = ctx.actor as string;
  const now = ctx.now;

  const save = async (
    slotId: string,
    input: unknown,
    write: (spec: PageSpec) => Promise<Record<string, unknown>>,
  ) => {
    const checked = checkSpec(input);
    if (checked.spec === undefined || checked.uses === undefined) throw refused(checked.issues);
    const slotName = slots.byId.get(slotId) as string;
    const run = await dryRun(store, ctx, checked.spec, checked.uses, slotName);
    const issues = [...checked.issues, ...run.issues];
    if (issues.some((x) => x.level === "error")) throw refused(issues);
    const warnings = issues.filter((x) => x.level === "warning");
    if (params["dry_run"] === true)
      return {
        saved: false,
        dry_run: true,
        spec: checked.spec,
        ...(warnings.length ? { warnings } : {}),
      };
    const r = await write(checked.spec);
    return { saved: true, ...r, ...(warnings.length ? { warnings } : {}) };
  };

  if (op === "create") {
    const slotId = slotOf(slots, params["slot"]);
    const slotName = slots.byId.get(slotId) as string;
    let input = params["spec"];
    let template: string | null = null;
    if (params["template"] !== undefined) {
      if (input !== undefined) throw invalid("spec", "give a template or a spec, not both");
      try {
        input = expandTemplate(params["template"], params["bind"], slotName);
      } catch (e) {
        if (e instanceof TemplateError) throw invalid(e.path, e.message);
        throw e;
      }
      template = params["template"] as string;
    } else if (input === undefined) {
      throw invalid("template", "give a template with bind, or a whole spec");
    }
    return save(slotId, input, async (spec) => {
      const id = `pg_${randomBytes(8).toString("hex")}`;
      await store.write(async (tx) => {
        for (const d of DDL) await tx.exec(d);
        const n = await tx.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM page_docs WHERE slot_id = $1",
          [slotId],
        );
        if ((n.rows[0]?.n ?? 0) >= MAX_PAGES_PER_SLOT)
          throw new ContractError("too_large", `a slot has at most ${MAX_PAGES_PER_SLOT} pages`);
        const text = JSON.stringify(spec);
        await tx.query(
          "INSERT INTO page_docs (id, slot_id, title, spec, ver, template, created_by, created_at, updated_by, updated_at) VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $6, $7)",
          [id, slotId, spec.title, text, template, by, now],
        );
        await tx.query(
          "INSERT INTO page_revisions (page_id, ver, title, spec, by_actor, at, note) VALUES ($1, 1, $2, $3, $4, $5, $6)",
          [
            id,
            spec.title,
            text,
            by,
            now,
            note || (template !== null ? `from template ${template}` : "created"),
          ],
        );
      });
      return {
        id,
        slot: slotName,
        ver: 1,
        title: spec.title,
        ...(template !== null ? { template, spec } : {}),
      };
    });
  }

  if (!(await tablesExist(store)))
    throw new ContractError("not_found", "no such page", { param: "id" });
  const row = await getPage(store, params["id"], slots.byId);
  if (params["ver"] !== row.ver)
    throw new ContractError(
      "read_first",
      `the page is at ver ${row.ver}: read it again (saveslot_page_read) and send your change on top of it`,
      { reason: "no_read", current_ver: row.ver },
    );
  const old = JSON.parse(row.spec) as PageSpec;
  const bump = async (spec: PageSpec | null, revisionNote: string) => {
    const ver = row.ver + 1;
    await store.write(async (tx) => {
      const changed =
        spec === null
          ? await tx.query("DELETE FROM page_docs WHERE id = $1 AND ver = $2 RETURNING id", [
              row.id,
              row.ver,
            ])
          : await tx.query(
              "UPDATE page_docs SET title = $2, spec = $3, ver = $4, updated_by = $5, updated_at = $6 WHERE id = $1 AND ver = $7 RETURNING id",
              [row.id, spec.title, JSON.stringify(spec), ver, by, now, row.ver],
            );
      if (changed.rows.length === 0)
        throw new ContractError("read_first", "the page changed meanwhile: read it again", {
          reason: "no_read",
        });
      await tx.query(
        "INSERT INTO page_revisions (page_id, ver, title, spec, by_actor, at, note) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [
          row.id,
          ver,
          spec?.title ?? row.title,
          spec === null ? null : JSON.stringify(spec),
          by,
          now,
          revisionNote,
        ],
      );
    });
    return ver;
  };

  if (op === "delete") {
    const ver = await bump(null, "deleted");
    return { deleted: true, id: row.id, ver };
  }
  if (op === "revert") {
    const to = params["to"];
    if (typeof to !== "number" || !Number.isInteger(to))
      throw invalid("to", "the revision's ver to go back to");
    const r = await store.read((tx) =>
      tx.query<{ spec: string | null }>(
        "SELECT spec FROM page_revisions WHERE page_id = $1 AND ver = $2",
        [row.id, to],
      ),
    );
    const text = r.rows[0]?.spec;
    if (text == null) throw new ContractError("not_found", "no such revision", { param: "to" });
    return save(row.slot_id, JSON.parse(text), async (spec) => {
      const ver = await bump(spec, note || `back to ver ${to}`);
      return { id: row.id, ver, title: spec.title };
    });
  }
  // update
  const input = updatedSpec(old, params);
  return save(row.slot_id, input, async (spec) => {
    const ver = await bump(spec, note);
    return { id: row.id, ver, title: spec.title };
  });
}
