// Evaluating an Artifact (12-artifacts/03-evaluation): running the queries of one revision with
// one set of parameters, as the caller, on the referenced slot only. Viewing, an Agent's read and
// the trial run at save time all go through here.
//
// - The visible range is the caller's narrowed to the referenced slot (§2): restricted SQL then
//   finds no table of another slot, and no name is ambiguous across slots.
// - One evaluation instant for every query (§4): it is the call's `now`.
// - Each query once, in the order of `queries`, each its own read with the read origin (§6).
// - A budget for the whole evaluation: the queries not reached in it are `skipped`; each query's
//   statement timeout is what is left of it, at most the per-query timeout.
// - A failure is the query's own (`failed`, with its error code and reason); only an error that is
//   not the query's (the store gone, a fault) fails the whole evaluation.
// - The response is at most 4 MiB: rows are cut from the later queries first (§4).

import type {
  ArtifactSpec,
  QueryDecl,
  QueryResultShape,
  ResolvedParam,
} from "@fluxvita/saveslot-artifact";
import { queryArgs } from "@fluxvita/saveslot-artifact";
import type { ArtifactColumn, ArtifactEvaluation, QueryOutcome } from "@fluxvita/saveslot-contract";
import {
  type LinkedProviders,
  type OpsContext,
  type ReadEntry,
  ReadError,
  type SqlReadResult,
  sql,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";

/**
 * The evaluation budget (08-open-questions «The evaluation budget of Artifacts»: provisional,
 * until load testing): each query's timeout, and the whole evaluation's, by mode.
 */
export const ARTIFACT_QUERY_TIMEOUT_MS = 3_000;
export const ARTIFACT_BUDGET_MS = { server: 10_000, local: 5_000 } as const;
/** The response of one evaluation (12-artifacts/03-evaluation §9). */
export const ARTIFACT_RESPONSE_MAX_BYTES = 4 * 1024 * 1024;
/** A query's rows when its `max_rows` is not given. */
export const ARTIFACT_DEFAULT_ROWS = 100;

/** Why a query failed, for the health check and the trial run (`query_failed`). */
export interface QueryFailure {
  readonly code: string;
  readonly reason?: string;
  readonly line?: number;
  /** Seconds, of a failure of the moment only (`unavailable`): the same query may work later. */
  readonly retry_after?: number;
  /**
   * What the read says of the SQL, which can quote names of it; not of a timeout, nor of a fault of
   * our own, whose words `sql` does not give either (../contract-error.ts).
   */
  readonly message?: string;
  /** The fix the read gives, such as the SQL fragment to write instead. */
  readonly suggestion?: string;
}

/** A table's ID, as the evaluation result gives it. */
type TableId = NonNullable<ArtifactEvaluation["tables"]>[number];

export interface Evaluated {
  /** By query name, in the order of `queries`. */
  readonly queries: Record<string, QueryOutcome>;
  /** The results of the queries that ran, rows uncut: for the bindings and the baselines. */
  readonly results: ReadonlyMap<string, QueryResultShape>;
  readonly failures: ReadonlyMap<string, QueryFailure>;
  /** The queries not reached in the budget, in order. */
  readonly skipped: readonly string[];
  /**
   * The tables the queries that succeeded read, as their analysis bound them, each once, in the order
   * first read (12-artifacts/03-evaluation «Results» `tables`).
   */
  readonly tables: readonly TableId[];
}

export interface EvaluationInput {
  readonly store: TenantStore;
  /** The caller's context, its `now` the evaluation instant and its visibility already narrowed. */
  readonly ctx: OpsContext;
  readonly spec: ArtifactSpec;
  readonly params: Record<string, ResolvedParam>;
  /** The read origin of each query's read. */
  readonly origin: {
    readonly artifact: string;
    readonly rev: number;
    readonly trial?: true;
    /** Made for an account it is shared with: not the owner's reading (06-sharing §4). */
    readonly share?: string;
    readonly viewer?: string;
  };
  readonly budgetMs: number;
  readonly linked?: LinkedProviders;
  /** Milliseconds, for the budget; `performance.now` by default. */
  readonly clock?: () => number;
  /** A statement the database refused: its SQLSTATE goes to the service log, never its text. */
  readonly onDatabaseError?: (e: unknown) => void;
  /**
   * The reads handed back instead of kept (a save's trial run): the caller keeps them once it
   * knows the revision its origin names (12-artifacts/03-evaluation §6).
   */
  readonly deferReads?: (entry: ReadEntry) => void;
  /**
   * The columns each query's outcome keeps, by query name (12-artifacts/06-sharing
   * «4. What the other account sees»), taken before the outcomes are cut to size; all
   * of them when not given.
   */
  readonly columns?: ReadonlyMap<string, readonly string[]>;
}

/**
 * The columns a block binds to, and a binding error names: names, types and units. A display name
 * is not one of them (decision `display-labels` §5), so changing one changes no binding nor hash.
 */
export const boundColumns = (
  columns: readonly (ArtifactColumn & { label?: unknown })[],
): ArtifactColumn[] => columns.map(({ label: _l, ...c }) => c);

/** The result's columns, with the display names of the fields taken as they are (`QueryOutcome`). */
export const columnsOf = (
  r: SqlReadResult,
): Array<ArtifactColumn & { label?: Record<string, string> }> =>
  r.columns.map((c) => ({
    name: c.name,
    type: c.type as ArtifactColumn["type"],
    ...(c.unit !== undefined ? { unit: c.unit } : {}),
    ...(c.label !== undefined ? { label: { ...c.label } } : {}),
  }));

/** A query's own failure, or undefined for an error that is not one (rethrown). */
export function failureOf(e: unknown): QueryFailure | undefined {
  if (!(e instanceof ReadError)) {
    // The service's own refusals of a read come as ContractErrors with a code (a linked table's).
    const x = e as {
      name?: unknown;
      code?: unknown;
      detail?: { reason?: unknown; retry_after?: unknown };
    } | null;
    if (x?.name === "ContractError" && typeof x.code === "string")
      return {
        code: x.code,
        ...(typeof x.detail?.reason === "string" ? { reason: x.detail.reason } : {}),
        ...retryOf(x.code, x.detail?.retry_after),
      };
    return undefined;
  }
  const detail = e.detail as {
    reason?: unknown;
    line?: unknown;
    retry_after?: unknown;
    suggestion?: unknown;
  };
  const said =
    e.code !== "sql_timeout" && (e.code !== "internal" || detail.reason === "not_implemented");
  return {
    code: e.code,
    ...(typeof detail.reason === "string" ? { reason: detail.reason } : {}),
    ...(typeof detail.line === "number" ? { line: detail.line } : {}),
    ...retryOf(e.code, detail.retry_after),
    ...(said ? { message: e.message } : {}),
    ...(typeof detail.suggestion === "string" ? { suggestion: detail.suggestion } : {}),
  };
}

const retryOf = (code: string, after: unknown): { retry_after?: number } =>
  code === "unavailable" && typeof after === "number" ? { retry_after: after } : {};

/** Runs the queries of `spec`: the outcomes, the results that ran, the failures, the skipped. */
export async function evaluateQueries(o: EvaluationInput): Promise<Evaluated> {
  const clock = o.clock ?? (() => performance.now());
  const deadline = clock() + o.budgetMs;
  const queries: Record<string, QueryOutcome> = {};
  const results = new Map<string, QueryResultShape>();
  const failures = new Map<string, QueryFailure>();
  const skipped: string[] = [];
  const tables = new Set<TableId>();
  for (const [name, q] of Object.entries(o.spec.queries) as [string, QueryDecl][]) {
    const left = deadline - clock();
    if (left <= 0 || skipped.length > 0) {
      skipped.push(name);
      queries[name] = { status: "skipped" };
      continue;
    }
    const maxRows = q.max_rows ?? ARTIFACT_DEFAULT_ROWS;
    // The statement's timeout: what is left of the budget, at most a query's own.
    const timeoutMs = Math.max(1, Math.min(ARTIFACT_QUERY_TIMEOUT_MS, Math.floor(left)));
    try {
      const r = await sql(
        o.store,
        o.ctx,
        { sql: q.sql, params: queryArgs(o.spec, q, o.params), max_rows: maxRows },
        {
          timeoutMs,
          origin: o.origin,
          ...(o.linked !== undefined ? { linked: o.linked } : {}),
          ...(o.onDatabaseError !== undefined ? { onDatabaseError: o.onDatabaseError } : {}),
          ...(o.deferReads !== undefined ? { deferKeep: o.deferReads } : {}),
          onTables: (read) => {
            for (const t of read) tables.add(t);
          },
        },
      );
      const columns = columnsOf(r);
      const rows = r.rows.map((row) => [...row]);
      // What a block binds to: names, types and units; a display name is not checked against.
      results.set(name, { columns: boundColumns(columns), rows });
      const keep = o.columns?.get(name);
      const kept = columns.flatMap((c, k) =>
        keep === undefined || keep.includes(c.name) ? [k] : [],
      );
      queries[name] = {
        status: "ok",
        columns: kept.map((k) => columns[k] as (typeof columns)[number]),
        rows: keep === undefined ? rows : rows.map((row) => kept.map((k) => row[k] ?? null)),
        ...(r.next_position !== undefined || r.truncated !== undefined ? { truncated: true } : {}),
        ...(r.linked !== undefined
          ? { linked: r.linked as (QueryOutcome & { status: "ok" })["linked"] }
          : {}),
        ...(r.marks_summary !== undefined
          ? {
              marks_summary: r.marks_summary as NonNullable<
                QueryOutcome & { status: "ok" }
              >["marks_summary"],
            }
          : {}),
      };
    } catch (e) {
      const f = failureOf(e);
      if (f === undefined) throw e;
      // Cut by what was left of the budget, not by its own timeout: not reached in the budget
      // (04-contract §18 «Health check»: health only from evaluations done within it).
      if (f.code === "sql_timeout" && timeoutMs < ARTIFACT_QUERY_TIMEOUT_MS) {
        skipped.push(name);
        queries[name] = { status: "skipped" };
        continue;
      }
      failures.set(name, f);
      queries[name] = {
        status: "failed",
        error: { code: f.code as never, ...(f.reason !== undefined ? { reason: f.reason } : {}) },
      };
    }
  }
  return { queries: cutToSize(queries), results, failures, skipped, tables: [...tables] };
}

/**
 * The outcomes within the response size: rows cut from the later queries first, each query cut
 * marked `truncated_by: "response_size"` (12-artifacts/03-evaluation §4). What the rest of the
 * response holds is counted generously, so the whole stays under the limit.
 */
export function cutToSize(
  queries: Record<string, QueryOutcome>,
  max = ARTIFACT_RESPONSE_MAX_BYTES,
): Record<string, QueryOutcome> {
  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v), "utf8");
  // Room for the rest of the evaluation result (ids, params, etag, blocks_meta).
  let total = bytes(queries) + 64 * 1024;
  if (total <= max) return queries;
  const out: Record<string, QueryOutcome> = { ...queries };
  for (const name of Object.keys(queries).reverse()) {
    const q = out[name];
    if (q?.status !== "ok") continue;
    if (!q.rows.length) continue;
    const rows = [...q.rows];
    const cut = { ...q, rows, truncated: true, truncated_by: "response_size" } as const;
    total += bytes(cut) - bytes(q);
    while (rows.length > 0 && total > max) total -= bytes(rows.pop()) + (rows.length ? 1 : 0);
    out[name] = cut;
    if (total <= max) break;
  }
  // A provider can report enough separate omissions to fill the budget even with no rows.
  if (total > max) {
    for (const name of Object.keys(out).reverse()) {
      const q = out[name];
      if (q?.status !== "ok" || !q.linked?.length) continue;
      const { linked: _, ...rest } = q;
      const cut = { ...rest, truncated: true, truncated_by: "response_size" } as const;
      total += bytes(cut) - bytes(q);
      out[name] = cut;
      if (total <= max) break;
    }
  }
  return out;
}
