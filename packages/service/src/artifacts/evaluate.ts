// Evaluating an Artifact (12-artifacts/03-evaluation): running the queries of one revision with
// one set of parameters, as the caller, on the declared slots only. Viewing, an Agent's read and
// the trial run at save time all go through here.
//
// - The visible range is the caller's narrowed to the declared slot IDs (§2).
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
import type { Bindings } from "./storage.ts";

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
  readonly bindings: Bindings;
  readonly versions: NonNullable<ArtifactEvaluation["query_versions"]>;
}

export interface EvaluationInput {
  /** null collects references on creation. Otherwise each reference must still bind. */
  readonly bindings?: Bindings | null;
  /** Only an explicit edit to a query's SQL may establish different references. */
  readonly changedQueries?: ReadonlySet<string>;
  readonly store: TenantStore;
  /** The caller's context, its `now` the evaluation instant and its visibility already narrowed. */
  readonly ctx: OpsContext;
  readonly spec: ArtifactSpec;
  readonly params: Record<string, ResolvedParam>;
  /** The read origin of each query's read. */
  readonly origin: { readonly artifact: string; readonly rev: number; readonly trial?: true };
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
function failureOf(e: unknown): QueryFailure | undefined {
  if (!(e instanceof ReadError)) {
    // The service's own refusals of a read come as ContractErrors with a code (a linked table's).
    const x = e as { name?: unknown; code?: unknown; detail?: { reason?: unknown } } | null;
    if (x?.name === "ContractError" && typeof x.code === "string")
      return {
        code: x.code,
        ...(typeof x.detail?.reason === "string" ? { reason: x.detail.reason } : {}),
      };
    return undefined;
  }
  const detail = e.detail as { reason?: unknown; line?: unknown };
  return {
    code: e.code,
    ...(typeof detail.reason === "string" ? { reason: detail.reason } : {}),
    ...(typeof detail.line === "number" ? { line: detail.line } : {}),
  };
}

/** Runs the queries of `spec`: the outcomes, the results that ran, the failures, the skipped. */
export async function evaluateQueries(o: EvaluationInput): Promise<Evaluated> {
  const clock = o.clock ?? (() => performance.now());
  const deadline = clock() + o.budgetMs;
  const bindings: Bindings = Object.create(null);
  const versions: Evaluated["versions"] = Object.create(null);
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
          ...(o.bindings === undefined
            ? {}
            : {
                checkReferences: (
                  refs: readonly { slot: string; table: string; qualified?: boolean }[],
                  slots?: ReadonlyMap<string, { readonly sv: number }>,
                ) => {
                  const pairs: [string, string][] = refs.map((x) => [x.slot, x.table]);
                  const collect = o.bindings === null || o.changedQueries?.has(name);
                  const expected = bindings[name] ?? (collect ? undefined : o.bindings?.[name]);
                  const matches =
                    expected === undefined
                      ? collect
                      : expected.length === pairs.length &&
                        expected.every(
                          ([slot, table], i) => slot === pairs[i]?.[0] && table === pairs[i]?.[1],
                        );
                  if (refs.some((x) => !x.qualified) || !matches)
                    throw new ReadError(
                      "sql_rejected",
                      "Qualify each table with its slot and check the original table identities.",
                      { reason: "unknown_name" },
                    );
                  bindings[name] = pairs;
                  if (slots)
                    versions[name] = Object.fromEntries([...slots].map(([id, s]) => [id, s.sv]));
                },
              }),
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
      queries[name] = {
        status: "ok",
        columns,
        rows,
        ...(r.next_position !== undefined || r.truncated !== undefined ? { truncated: true } : {}),
        ...(r.marks_summary !== undefined
          ? {
              marks_summary: r.marks_summary as NonNullable<
                QueryOutcome & { status: "ok" }
              >["marks_summary"],
            }
          : {}),
      };
    } catch (e) {
      delete bindings[name];
      delete versions[name];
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
  return {
    bindings,
    versions,
    queries: cutToSize(queries),
    results,
    failures,
    skipped,
    tables: [...tables],
  };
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
    const rows = [...q.rows];
    while (rows.length > 0 && total > max) total -= bytes(rows.pop()) + 1;
    if (rows.length < q.rows.length)
      out[name] = { ...q, rows, truncated: true, truncated_by: "response_size" };
    if (total <= max) break;
  }
  return out;
}
