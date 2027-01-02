// `log.verify` (docs/zh-CN/spec/04-contract.md §17; 04-contract-types.md §8.4): checks the log's
// header chain, content checksums, index columns, removals and restore gaps, in one read
// transaction. `log.end` (§8.5): the newest event's seq and recorded time. For user sessions only.

import { leftBehind } from "../delete/left-blocks.ts";
import { entriesLeftBehind } from "../delete/left-in-entries.ts";
import { valuesLeftBehind } from "../delete/left-values.ts";
import {
  ExportError,
  type ExportSummary,
  exportBatch,
  exportStart,
  type LogVerifyResult,
  verifyLog,
} from "../log/index.ts";
import type { TenantStore } from "../store/ports.ts";
import type { OpsContext } from "./context.ts";
import { coveredPeriods } from "./covered-periods.ts";
import { OpsError } from "./errors.ts";
import { begin } from "./management.ts";
import { orFailed } from "./or-failed.ts";
import { wrongEntries, wrongValues } from "./wrong-values.ts";

/** `log.verify` for a user session. `covered`: whether the periods covered are listed, with values. */
export async function logVerify(
  store: TenantStore,
  ctx: OpsContext,
  params: { readonly covered?: unknown } = {},
): Promise<LogVerifyResult> {
  const listed = flagParam(params.covered, "covered") === true;
  return store.read(async (tx) => {
    await begin(tx, ctx);
    const checked = await verifyLog(tx);
    // Reported apart, not problems of the log: what deletions carried out left behind, and values
    // that are not what the log gives.
    return {
      ...checked,
      left_in_entries: await orFailed(tx, entriesLeftBehind),
      left_values: await orFailed(tx, valuesLeftBehind),
      left_blocks: await orFailed(tx, async (t) => {
        const { left, kept } = await leftBehind(t);
        return {
          left: left.map(({ seq, path, kind, deletion }) => ({ seq, path, kind, deletion })),
          ...(kept.length === 0
            ? {}
            : {
                kept: kept.map(({ seq, path, why, deletion }) => ({ seq, path, why, deletion })),
              }),
        };
      }),
      values: await orFailed(tx, async (t) => wrongEntries(await wrongValues(t))),
      covered: await orFailed(tx, async (t) => {
        const { certain, total, periods } = await coveredPeriods(t);
        return { certain, ...(listed ? { total, periods } : {}) };
      }),
    };
  });
}

/** 04-contract-types §8.5 `LogEndResult`: the newest event, or null for a log with none. */
export type LogEnd = { readonly seq: number; readonly recorded_at: string } | null;

/**
 * `log.end` for a user session: the seq and recorded time (the events' `at`, as every recorded
 * time the contract gives) of the newest event. What `saveslot status` measures the clock against
 * (02-architecture §8).
 */
export async function logEnd(store: TenantStore, ctx: OpsContext): Promise<LogEnd> {
  return store.read(async (tx) => {
    await begin(tx, ctx);
    const r = await tx.query<{ seq: string | number; at: string }>(
      "SELECT seq, at FROM log_events ORDER BY seq DESC LIMIT 1",
    );
    const last = r.rows[0];
    return last === undefined ? null : { seq: Number(last.seq), recorded_at: last.at };
  });
}

/**
 * How long a service streaming an export waits for its reader to take a step's lines before it
 * gives the export up and cuts the connection (02-architecture §8 «Format versions, export, import and restore»).
 */
export const EXPORT_STALL_MS = 30_000;

/** An export parameter as a count: a number, or its digits (the query string's form). */
function countParam(v: unknown, param: string): number | undefined {
  if (v === undefined) return undefined;
  const n = typeof v === "string" && /^(0|[1-9]\d*)$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) {
    throw new OpsError("invalid_argument", `${param} is not a count`, {
      reason: "malformed",
      param,
    });
  }
  return n;
}

/** A parameter as a boolean: a boolean, or `true` / `false` (the query string's form). */
function flagParam(v: unknown, param: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (v === true || v === "true") return true;
  if (v === false || v === "false") return false;
  throw new OpsError("invalid_argument", `${param} is true or false`, {
    reason: "malformed",
    param,
  });
}

/**
 * `export` for a user session (04-contract §17; 04-contract-types §8.4): the whole log, not what
 * a credential may see, written line by line through `sink` inside one read transaction. The
 * parameters are the contract's (`after_seq`, `include_pending_deletion`), given as the query
 * string gives them or as JSON does.
 */
export async function exportLog(
  store: TenantStore,
  ctx: OpsContext,
  params: Readonly<Record<string, unknown>>,
  sink: (line: string) => Promise<void>,
): Promise<ExportSummary> {
  // One short read transaction per step (the manifest, then each batch); the sink is awaited
  // between them, outside any transaction, so a slow reader holds no transaction and the
  // tenant's other reads and writes go on (on PGlite they share one queue with this).
  const start = await exportOpening(store, ctx, params);
  await sink(start.line);
  for (let from: number | undefined = start.after; from !== undefined; ) {
    const at = from;
    const b: Awaited<ReturnType<typeof exportBatch>> = await store
      .read((tx) => exportBatch(tx, start, at))
      .catch(refusal);
    for (const line of b.lines) await sink(line);
    from = b.next;
  }
  return {
    upto: start.upto,
    events: start.events,
    pendingDeletions: start.included ? "included" : "placeholder",
  };
}

const refusal = (e: unknown): never => {
  if (e instanceof ExportError && e.code === "invalid_after_seq") {
    throw new OpsError("invalid_argument", e.message, { reason: "malformed", param: "after_seq" });
  }
  throw e;
};

/** `exportLog`'s first step, every refusal of its parameters in it: alone, it exports nothing. */
export async function exportOpening(
  store: TenantStore,
  ctx: OpsContext,
  params: Readonly<Record<string, unknown>>,
): Promise<Awaited<ReturnType<typeof exportStart>>> {
  for (const k of Object.keys(params)) {
    if (k !== "after_seq" && k !== "include_pending_deletion") {
      throw new OpsError("invalid_argument", `unknown parameter ${k}`, {
        reason: "malformed",
        param: k,
      });
    }
  }
  const afterSeq = countParam(params["after_seq"], "after_seq");
  const includePendingDeletion = flagParam(
    params["include_pending_deletion"],
    "include_pending_deletion",
  );
  return store
    .read(async (tx) => {
      await begin(tx, ctx);
      return exportStart(tx, { afterSeq, includePendingDeletion, exportedAt: ctx.now });
    })
    .catch(refusal);
}
