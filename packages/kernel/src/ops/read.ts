// The read operations `query`, `history`, `catalog`, `pending`, `sources` and `reads.list` (docs/zh-CN/spec/04-contract-types.md §4.2, §4.3, §4.5, §4.6, §4.8, §8.3): the call context and the
// parameters into `read`, in one read transaction of the tenant store; the read is recorded once it
// succeeded and before it is returned: written at once where the store has `recordReads`, else in
// its read buffer (`keepRead`; 02-architecture §7 «Durability of read_log»). A caller may keep
// less of a read than was asked for (`Fit`): what is recorded is then what it keeps.

import type {
  CompiledDerivedTable,
  CompiledLinkedTable,
  CompiledTable,
  SlotId,
  TableId,
  TenantId,
} from "@fluxvita/saveslot-contract-core";
import { noteActivitySeen, type ReadEntry, type ReadOrigin, readBufferOf } from "../audit/index.ts";
import {
  type LinkedProvider,
  type LinkedProviders,
  LinkedResolutionMalformed,
  NO_LINKED_PROVIDERS,
} from "../linked/index.ts";
import { HINTS_WORK_MAX } from "../read/hints.ts";
import {
  type ActivityFeedResult,
  type ActivityTablesResult,
  type AsOfResult,
  activityInTx,
  analyzeSqlInTx,
  type CatalogResult,
  type CatalogTablesResult,
  type ChangesResult,
  catalogInTx,
  cell,
  decodeLinkedRows,
  derivedParams,
  historyInTx,
  type LinkedCatalogFacts,
  type LinkedFetch,
  type LinkedRange,
  LinkedRowShape,
  type LinkedSqlFetch,
  type LinkedSqlRef,
  type LookupReadResult,
  lastExecutedDeletionInTx,
  linkedRange,
  lookupInTx,
  lookupLinkedStatement,
  type NamedTable,
  type PendingReadResult,
  pendingInTx,
  pendingItemNowInTx,
  pendingItemTypeInTx,
  policyGetInTx,
  providerRange,
  type QueryReadResult,
  queryInTx,
  queryLinked,
  ReadError,
  type ReadsListResult,
  readsListInTx,
  resolveTableAt,
  type SlotPolicy,
  type SourcesResult,
  SQL_TIMEOUT_MS,
  type SqlNames,
  type SqlReadResult,
  sourcesInTx,
  sqlInTx,
  sqlLinkedRefs,
  type TimelineResult,
  visibleSlots,
  withinRange,
} from "../read/index.ts";
import { computedAtRead } from "../rules/index.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { sessionRoleOf } from "../store/session-role.ts";
import { type SqlReader, sqlReaderOf } from "../store/sql-reader.ts";
import { usersOnlyDecisions } from "../write/index.ts";
import { createOpsContext, type OpsContext } from "./context.ts";
import { deletionStatesOf } from "./deletion-states.ts";
import { flushReads, keepRead, keepReads } from "./flush-reads.ts";
import { newReadId } from "./ids.ts";
import { residueStatus } from "./purge-residue.ts";
import { callerOf } from "./schema-linked.ts";

/**
 * How much of a read the caller keeps: given the result as first computed, at most how many of
 * its entries (rows, a timeline's entries, items, the catalog's tables); undefined keeps all.
 * Synchronous: the read waits on nothing of the caller's. The read is then computed once more
 * with `limit` that many, in the same read transaction, and only that one is recorded, so that
 * the rows recorded as read are exactly the rows the caller is given and the next page starts at
 * the first entry not kept. 0 keeps nothing: nothing is recorded and `NothingKept` is thrown. A
 * result that is no page (an item's detail, the catalog's tables or schema) can be kept whole or
 * not at all: only undefined and 0. Any other answer is the caller's fault; what `fit` throws
 * goes up as it is, with nothing recorded.
 */
export type Fit = (result: unknown) => number | undefined;

/** A read of which the caller's `Fit` kept nothing: nothing was recorded. */
export class NothingKept extends Error {
  override readonly name = "NothingKept";
  constructor() {
    super("the caller kept none of the read");
  }
}

/** How many entries a result is a page of; undefined for a result that is no page. */
type Count<R> = (result: R) => number | undefined;

const length = (x: unknown) => (Array.isArray(x) ? x.length : 0);

/**
 * Computes a read in one read transaction, kept to what `fit` says: computed once more with the
 * page size it gives (the parameter `size`: `limit`, or `sql`'s `max_rows`), or not at all when it
 * keeps nothing. The entry is the one to record.
 */
async function measured<R, E>(
  store: TenantStore,
  params: unknown,
  compute: (tx: ReadTx, params: unknown) => Promise<{ result: R; entry: E }>,
  count: Count<R>,
  fit: Fit | undefined,
  size = "limit",
): Promise<{ result: R; entry: E }> {
  return store.read(async (tx) => {
    const first = await compute(tx, params);
    if (fit === undefined) return first;
    const keep = fit(first.result);
    if (keep === undefined) return first;
    if (keep === 0) throw new NothingKept();
    const n = count(first.result);
    if (n === undefined || !Number.isSafeInteger(keep) || keep < 1 || keep >= n) {
      throw new Error("a read's fit kept an amount the read does not have");
    }
    const asked = typeof params === "object" && params !== null ? params : {};
    return compute(tx, { ...asked, [size]: keep });
  });
}

/** A linked table's limits a fetch (04-contract «Reading linked tables»; 08 «Numeric values and details of the interfaces»). */
export const LINKED_ROWS_MAX = 5_000;
export const LINKED_BYTES_MAX = 8 * 1024 * 1024;
/** All linked tables of one `sql` statement together. */
export const SQL_LINKED_ROWS_MAX = 20_000;
export const SQL_LINKED_BYTES_MAX = 16 * 1024 * 1024;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The rows of a linked table for this call (04-contract «Reading linked tables»): asked of its provider once,
 * outside any transaction (a tenant's reads and writes take turns in one queue, and a fetch is a
 * network call). The provider's answers that are not rows are the contract's errors.
 */
async function fetchLinked(
  ctx: OpsContext,
  named: {
    readonly slot: { readonly name: string; readonly timezone: string };
    readonly table: NamedTable["table"];
  },
  asked: LinkedRange,
  providers: LinkedProviders,
): Promise<LinkedFetch> {
  const t = named.table as CompiledLinkedTable;
  const qualified = `${named.slot.name}.${t.name}`;
  const provider = providers(t.link.provider);
  if (provider === undefined)
    throw new ReadError("unavailable", "no provider of linked tables is configured", {
      reason: "linked_not_configured",
    });
  // Anything the provider throws is its defect, nothing of it passed on (02 «What a provider gives back that the kernel cannot use»).
  let a: Awaited<ReturnType<typeof provider.read>>;
  try {
    a = await provider.read({
      tenant: ctx.tenant as TenantId,
      target: t.link.target,
      structure_version: t.link.structure_version,
      caller: callerOf(ctx.actor, ctx.visibility),
      ...(asked.range !== undefined
        ? { range: providerRange(t, asked.range, named.slot.timezone) as { from: string } }
        : {}),
      fields: t.fields.map((f) => f.name),
      // One more than the limit: more than it is too large, not cut.
      limits: { rows: LINKED_ROWS_MAX + 1, bytes: LINKED_BYTES_MAX },
    });
  } catch {
    throw new LinkedResolutionMalformed("provider_error");
  }
  switch (a.outcome) {
    case "unreachable":
      throw new ReadError("unavailable", "the provider of linked tables was not reached", {
        reason: "linked_unreachable",
        retry_after: a.retry_after,
      });
    case "unsupported":
      throw new ReadError("unavailable", "the provider of linked tables does not support this", {
        reason: "linked_unsupported",
      });
    // The deployment's key refused, an answer not of the interface's shape: `internal`, the
    // problem in the service log.
    case "key_refused":
    case "answer_shape":
      throw new LinkedResolutionMalformed(a.outcome);
    case "structure_unavailable":
      throw new ReadError(
        "invalid_argument",
        "the provider no longer serves the structure the table was registered with",
        {
          reason: "linked_structure_changed",
          param: "table",
          table: qualified,
          registered_version: t.link.structure_version,
          current_version: a.current_version,
        } as never,
      );
    case "target_not_found":
      throw new ReadError("invalid_argument", "the linked table's target is gone", {
        reason: "linked_target_not_found",
        param: "table",
        table: qualified,
      } as never);
    default:
      break;
  }
  const bytes = Buffer.byteLength(JSON.stringify(a.rows), "utf8");
  // Cut by the provider at the rows or bytes asked for (one row more than the limit, the byte
  // limit): more than the limits, never given as a complete answer (04-contract «Reading linked tables»).
  if (a.truncated !== undefined || a.rows.length > LINKED_ROWS_MAX || bytes > LINKED_BYTES_MAX)
    throw new ReadError("too_large", "the linked table's rows are over the limits", {
      reason: "linked",
      table: qualified,
      limit_rows: LINKED_ROWS_MAX,
      limit_bytes: LINKED_BYTES_MAX,
    } as never);
  // Withheld fields by the table's own field names only: anything else the provider wrote is
  // dropped, not passed on.
  const names = new Set(t.fields.map((f) => f.name));
  // Its moments as the contract writes an Instant: in UTC (the provider writes its own offset).
  const utc = (m: string) => new Date(Date.parse(m)).toISOString();
  const filtered = a.filtered.map((f) => {
    const { fields, from, to, ...rest } = f;
    const kept = fields?.filter((x) => names.has(x)) ?? [];
    return {
      ...(from !== undefined ? { from: utc(from) } : {}),
      ...(to !== undefined ? { to: utc(to) } : {}),
      ...rest,
      ...(kept.length > 0 ? { fields: kept } : {}),
    };
  });
  return { rows: a.rows, filtered };
}

/** The linked tables a derived rule reads, as the slot's version has them. */
function linkedReadBy(
  t: CompiledDerivedTable,
  tables: readonly CompiledTable[],
): CompiledLinkedTable[] {
  const ids = new Set(t.rule.depends_on.map((d) => d.table as string));
  return tables.filter((x): x is CompiledLinkedTable => x.kind === "linked" && ids.has(x.id));
}

/**
 * The rows fetched for the linked tables a rule reads, as cells by `f_<field ID>` (as `sql` holds
 * them): each fetched whole, outside any transaction. Over a table's limits, `too_large` naming the
 * derived table too, so that the way out (read the linked table itself with a time range) can be
 * said.
 */
async function fetchForRule(
  ctx: OpsContext,
  slot: NamedTable["slot"],
  derivedName: string,
  reads: readonly CompiledLinkedTable[],
  providers: LinkedProviders,
): Promise<Map<string, Record<string, unknown>[]>> {
  const out = new Map<string, Record<string, unknown>[]>();
  for (const t of reads) {
    let f: LinkedFetch;
    try {
      f = await fetchLinked(ctx, { slot, table: t }, {}, providers);
    } catch (e) {
      if (e instanceof ReadError && e.code === "too_large")
        throw new ReadError("too_large", e.message, {
          ...(e.detail ?? {}),
          derived: `${slot.name}.${derivedName}`,
        } as never);
      throw e;
    }
    let decoded: ReturnType<typeof decodeLinkedRows>;
    try {
      decoded = decodeLinkedRows(t, f, slot.timezone);
    } catch (e) {
      if (e instanceof LinkedRowShape) throw new LinkedResolutionMalformed("answer_shape");
      throw e;
    }
    out.set(
      t.id,
      decoded.map((x) =>
        Object.fromEntries(Object.entries(x).map(([id, v]) => [`f_${id}`, cell(v)])),
      ),
    );
  }
  return out;
}

/**
 * `query` of a derived table computed when read whose rule reads linked tables: the linked tables
 * fetched first, whole and outside any transaction, then the rule evaluated over them in a read
 * transaction that checks the definitions again (`handle_expired`, `definition_changed`). One fetch a
 * call, so no later page (as a linked table's read).
 */
async function queryDerivedOverLinked(
  store: TenantStore,
  ctx: OpsContext,
  params: Record<string, unknown>,
  fit: Fit | undefined,
  opts: { readonly linked?: LinkedProviders },
  was: NamedTable & { table: CompiledDerivedTable },
  reads: readonly CompiledLinkedTable[],
): Promise<QueryReadResult> {
  derivedParams(params, was, { now: ctx.now, task: ctx.task });
  if (Object.hasOwn(params, "position"))
    throw new ReadError("invalid_argument", "malformed", {
      reason: "malformed",
      param: "position",
    } as never);
  const rows = await fetchForRule(
    ctx,
    was.slot,
    was.table.name,
    reads,
    opts.linked ?? NO_LINKED_PROVIDERS,
  );
  const { result, entry } = await measured(
    store,
    params,
    async (tx, p) => {
      const named = await resolveTableAt(
        tx,
        params["table"],
        "table",
        await visibleSlots(tx, ctx.visibility),
      ).catch(() => undefined);
      if (named === undefined || !sameDefinition(was, named))
        throw new ReadError("handle_expired", "a definition changed since the fetch", {
          reason: "definition_changed",
          param: "table",
        } as never);
      return queryInTx(tx, {
        actor: ctx.actor,
        task: ctx.task,
        now: ctx.now,
        visibility: ctx.visibility,
        params: p,
        read: newReadId(),
        linkedRows: rows,
        ...(ctx.reads_unrecorded === true ? { readsUnrecorded: true as const } : {}),
      });
    },
    (r) => r.rows.length,
    fit,
  );
  await keepRead(store, ctx, entry);
  // One fetch a call: no later page (04-contract «Reading linked tables»).
  const { next_position: _, ...whole } = result as QueryReadResult & { next_position?: string };
  return whole as QueryReadResult;
}

/** Whether `now` is the definition `was` was fetched for: the same slot version and table. */
function sameDefinition(was: NamedTable, now: NamedTable): boolean {
  return (
    was.slot.slot === now.slot.slot &&
    was.slot.sv === now.slot.sv &&
    JSON.stringify(was.table) === JSON.stringify(now.table)
  );
}

/** Reads `params` (a `QueryParams` as the caller sent it) as `ctx.actor`. */
export async function query(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  fit?: Fit,
  opts: { readonly linked?: LinkedProviders } = {},
): Promise<QueryReadResult> {
  // A linked table: its definition read first, its rows fetched outside any transaction, then
  // read in one with the definition checked again (04-contract «Reading linked tables»).
  const named0 = isObj(params)
    ? await store
        .read(async (tx) => {
          const named = await resolveTableAt(
            tx,
            params["table"],
            "table",
            await visibleSlots(tx, ctx.visibility),
          );
          return named;
        })
        .catch(() => undefined)
    : undefined;
  // A derived table computed when read whose rule reads linked tables: those fetched first, whole
  // (a rule asks its provider for no range in this version), then the rule evaluated over them.
  if (
    named0 !== undefined &&
    named0.table.kind === "derived" &&
    computedAtRead(named0.table) &&
    isObj(params)
  ) {
    const derivedOf = named0 as NamedTable & { table: CompiledDerivedTable };
    const reads = linkedReadBy(derivedOf.table, derivedOf.slot.compiled.tables);
    if (reads.length > 0)
      return queryDerivedOverLinked(store, ctx, params, fit, opts, derivedOf, reads);
  }
  const linked = named0?.table.kind === "linked" ? named0 : undefined;
  if (linked !== undefined && isObj(params)) {
    const asked = linkedRange(params, linked, ctx.now);
    const fetched = await fetchLinked(ctx, linked, asked, opts.linked ?? NO_LINKED_PROVIDERS);
    try {
      const { result, entry } = await measured(
        store,
        params,
        async (tx, p) => {
          const named = await resolveTableAt(
            tx,
            params["table"],
            "table",
            await visibleSlots(tx, ctx.visibility),
          ).catch(() => undefined);
          if (named === undefined || !sameDefinition(linked, named))
            throw new ReadError("handle_expired", "the linked table's definition changed", {
              reason: "definition_changed",
              param: "table",
            } as never);
          return queryLinked(
            tx,
            {
              actor: ctx.actor,
              task: ctx.task,
              now: ctx.now,
              visibility: ctx.visibility,
              params: p,
              read: newReadId(),
            },
            p as Record<string, unknown>,
            named,
            asked,
            fetched,
          );
        },
        (r) => r.rows.length,
        fit,
      );
      await keepRead(store, ctx, entry);
      return result;
    } catch (e) {
      // A row the provider gave that does not fit the compiled types: the provider's defect.
      if (e instanceof LinkedRowShape) throw new LinkedResolutionMalformed("answer_shape");
      throw e;
    }
  }
  const { result, entry } = await measured(
    store,
    params,
    async (tx, p) => {
      // Resolved again in this transaction: a definition changed since the first look may make
      // the table one whose rows are fetched first (a linked table, or a derived table now over
      // one): handle_expired, as any definition changed after the fetch (04-contract «Reading linked tables»).
      if (isObj(params)) {
        const slots = await visibleSlots(tx, ctx.visibility);
        if (slots.some((s) => s.compiled.tables.some((t) => t.kind === "linked"))) {
          const now = await resolveTableAt(tx, params["table"], "table", slots).catch(
            () => undefined,
          );
          const fetchedFirst =
            now !== undefined &&
            (now.table.kind === "linked" ||
              (now.table.kind === "derived" &&
                computedAtRead(now.table) &&
                linkedReadBy(now.table, now.slot.compiled.tables).length > 0));
          if (fetchedFirst)
            throw new ReadError("handle_expired", "the table's definition changed", {
              reason: "definition_changed",
              param: "table",
            } as never);
        }
      }
      return queryInTx(tx, {
        actor: ctx.actor,
        task: ctx.task,
        now: ctx.now,
        visibility: ctx.visibility,
        params: p,
        read: newReadId(),
        ...(ctx.reads_unrecorded === true ? { readsUnrecorded: true as const } : {}),
      });
    },
    (r) => r.rows.length,
    fit,
  );
  await keepRead(store, ctx, entry);
  return result;
}

/** Reads `params` (a `HistoryParams`) as `ctx.actor`: `timeline`, `as_of` or `changes`. */
export async function history(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  fit?: Fit,
): Promise<TimelineResult | AsOfResult | ChangesResult> {
  const reads = readBufferOf(store);
  const { result, entry } = await measured(
    store,
    params,
    (tx, p) =>
      historyInTx(tx, {
        actor: ctx.actor,
        task: ctx.task,
        now: ctx.now,
        visibility: ctx.visibility,
        params: p,
        read: newReadId(),
        reads,
        ...(ctx.reads_unrecorded === true ? { readsUnrecorded: true as const } : {}),
      }),
    (r) =>
      "entries" in r
        ? length(r.entries)
        : "changes" in r
          ? length(r.changes)
          : length((r as { rows?: unknown }).rows),
    fit,
  );
  await keepRead(store, ctx, entry);
  return result;
}

/** The read audit (`reads.list`), for a user session. */
export async function readsList(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
): Promise<ReadsListResult> {
  // The reads so far are written first, in a transaction of their own, as before a write: the
  // list is then of the table alone, numbered as written (02-architecture §7 «Durability of read_log»).
  await flushReads(store, createOpsContext({ ...ctx, actor: "system", trigger: "flushReads" }));
  return store.read((tx) => readsListInTx(tx, { actor: ctx.actor, now: ctx.now, params }));
}

/**
 * `activity` (04-contract section 10): the operation feed, or the tables of a slot changed after a
 * position, as `ctx.actor` sees them. Not a read of rows: no read record is written (K10).
 */
export async function activity(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  /** Tests only: the heads a read scans at most, and the rows a source is read by at a time. */
  tuning?: { readonly scan?: number; readonly page?: number },
): Promise<ActivityFeedResult | ActivityTablesResult> {
  const r = await store.read((tx) =>
    activityInTx(tx, {
      actor: ctx.actor,
      visibility: ctx.visibility,
      params,
      ...(tuning !== undefined ? { tuning } : {}),
    }),
  );
  // Answered: the moment it last called activity, noted (../audit/activity-seen.ts), without
  // holding the answer for it (a failure is not thrown, and the next call writes it again).
  void noteActivitySeen(store, ctx.actor, ctx.now);
  return r;
}

/** `policy.get`: the policy in effect of one slot `ctx` sees (`params`: `{ slot }`). */
export async function policyGet(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
): Promise<SlotPolicy> {
  return store.read((tx) => policyGetInTx(tx, { visibility: ctx.visibility, params }));
}

/** Reads `params` (a `CatalogParams`) as `ctx.actor`: `list`, `table` or `schema`. */
export async function catalog(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  fit?: Fit,
  opts: {
    readonly linked?: LinkedProviders;
    /**
     * A provider at fault while asked for catalog facts (its key refused, an answer not of the
     * interface's shape, a throw): `catalog` answers all the same, its linked tables marked
     * unavailable, and the caller logs the problem.
     */
    readonly onLinkedProblem?: (problem: "key_refused" | "answer_shape" | "provider_error") => void;
  } = {},
): Promise<CatalogResult> {
  // One count of the tables worked out for the hints across the call: a list cut by the fit is
  // read again, and the second reading takes what the first left (04-contract §10 «Hints at the list level»).
  const work = { left: HINTS_WORK_MAX };
  const { result, entry } = await measured(
    store,
    params,
    (tx, p) =>
      catalogInTx(tx, {
        actor: ctx.actor,
        task: ctx.task,
        now: ctx.now,
        visibility: ctx.visibility,
        params: p,
        read: newReadId(),
        work,
      }),
    // The list is a page of tables; the tables and the schema are no page.
    (r) =>
      r.level === "list"
        ? r.slots.reduce((n, slot) => n + length((slot as { tables?: unknown }).tables), 0)
        : undefined,
    fit,
  );
  await keepRead(store, ctx, entry);
  return result.level === "table" ? withLinkedFacts(store, ctx, result, opts) : result;
}

/**
 * The catalog facts of the linked tables a `catalog` of tables gives (04-contract «Reading linked tables»):
 * asked of each provider once, for all its tables in the result, after the read and outside any
 * transaction. Whatever does not answer them (no provider, not reached in its time bound, too old,
 * at fault) marks them unavailable; `catalog` is never refused or held up for them.
 */
async function withLinkedFacts(
  store: TenantStore,
  ctx: OpsContext,
  result: CatalogTablesResult,
  opts: {
    readonly linked?: LinkedProviders;
    readonly onLinkedProblem?: (problem: "key_refused" | "answer_shape" | "provider_error") => void;
  },
): Promise<CatalogTablesResult> {
  const linked = result.tables.filter((t) => t.kind === "linked");
  if (linked.length === 0) return result;
  const slots = await store.read((tx) => visibleSlots(tx, ctx.visibility));
  const linkOf = (t: (typeof linked)[number]) => {
    const c = slots.find((s) => s.name === t.slot)?.compiled.tables.find((x) => x.name === t.table);
    return c?.kind === "linked" ? c.link : undefined;
  };
  const unavailable = { unavailable: true } as const;
  const facts = new Map<string, LinkedCatalogFacts>();
  const byProvider = new Map<string, { target: string; structure_version: string }[]>();
  for (const t of linked) {
    const l = linkOf(t);
    if (l === undefined) continue;
    const list = byProvider.get(l.provider) ?? [];
    if (!list.some((x) => x.target === l.target))
      list.push({ target: l.target, structure_version: l.structure_version });
    byProvider.set(l.provider, list);
  }
  for (const [name, targets] of byProvider) {
    const key = (target: string) => `${name}\u0000${target}`;
    const none = () => {
      for (const t of targets) facts.set(key(t.target), unavailable);
    };
    const provider = opts.linked?.(name);
    if (provider === undefined) {
      none();
      continue;
    }
    let a: Awaited<ReturnType<LinkedProvider["catalog"]>>;
    try {
      a = await provider.catalog({
        tenant: ctx.tenant as TenantId,
        caller: callerOf(ctx.actor, ctx.visibility),
        targets,
      });
    } catch {
      opts.onLinkedProblem?.("provider_error");
      none();
      continue;
    }
    if (a.outcome !== "catalog") {
      if (a.outcome === "key_refused" || a.outcome === "answer_shape")
        opts.onLinkedProblem?.(a.outcome);
      none();
      continue;
    }
    const utc = (m: string | undefined) => {
      const ms = m === undefined ? Number.NaN : Date.parse(m.replace(/\[[^\]]*\]$/, ""));
      return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
    };
    for (const t of targets) {
      const e = a.entries.find((x) => x.target === t.target);
      if (e === undefined || "unavailable" in e) {
        facts.set(key(t.target), unavailable);
        continue;
      }
      const earliest = utc(e.earliest);
      const latest = utc(e.latest);
      facts.set(key(t.target), {
        ...(e.rows !== undefined ? { rows: e.rows } : {}),
        ...(earliest !== undefined ? { earliest } : {}),
        ...(latest !== undefined ? { latest } : {}),
      });
    }
  }
  return {
    ...result,
    tables: result.tables.map((t) => {
      if (t.kind !== "linked" || t.link === undefined) return t;
      const l = linkOf(t);
      const f =
        l === undefined
          ? unavailable
          : (facts.get(`${l.provider}\u0000${l.target}`) ?? unavailable);
      return { ...t, link: { ...t.link, facts: f } };
    }),
  };
}

/** Reads `params` (a `SourcesParams`) as `ctx.actor`: the sources listed or searched, or one. */
export async function sources(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  fit?: Fit,
): Promise<SourcesResult> {
  const { result, entry } = await measured(
    store,
    params,
    (tx, p) =>
      sourcesInTx(tx, {
        actor: ctx.actor,
        task: ctx.task,
        now: ctx.now,
        visibility: ctx.visibility,
        params: p,
        read: newReadId(),
      }),
    // A list or a search is a page of sources; one source is no page.
    (r) => (r.mode === "get" ? undefined : r.sources.length),
    fit,
  );
  await keepRead(store, ctx, entry);
  return result;
}

/** Reads `params` (a `PendingParams`) as `ctx.actor`: the pending items, or one item's detail. */
/**
 * The pending item `id` as `ctx`'s caller sees it now: its type, state and `item_ver`, or
 * undefined when it does not see one (or it is a deletion). Not a read: nothing is recorded.
 */
export async function pendingItemNow(
  store: TenantStore,
  ctx: OpsContext,
  id: string,
): Promise<{ type: string; status: string; item_ver: string } | undefined> {
  return store.read((tx) => pendingItemNowInTx(tx, ctx.visibility, id));
}

/**
 * The type of the pending item `id` as `ctx`'s caller sees it, or undefined when it does not see
 * one (no such item, or out of range): for the service layer to check a decision's scope before
 * `resolve`. Not a read: nothing is recorded, nothing else of the item given.
 */
export async function pendingItemType(
  store: TenantStore,
  ctx: OpsContext,
  id: string,
): Promise<string | undefined> {
  return store.read((tx) => pendingItemTypeInTx(tx, ctx.visibility, id));
}

export async function pending(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  fit?: Fit,
  /** Local mode: a `deletion` item's store state says the erasure falls to the next start. */
  o: { readonly local?: boolean } = {},
): Promise<PendingReadResult> {
  const { result, entry } = await measured(
    store,
    params,
    (tx, p) =>
      pendingInTx(tx, {
        actor: ctx.actor,
        task: ctx.task,
        now: ctx.now,
        visibility: ctx.visibility,
        params: p,
        read: newReadId(),
        // The judging reads only: a read transaction serves it.
        usersOnly: (rtx, item) =>
          usersOnlyDecisions(rtx as Tx, item, { caller: ctx.actor, now: ctx.now }),
        deletionStates: (tx, id) =>
          deletionStatesOf(tx, {
            id,
            now: ctx.now,
            ...(o.local !== undefined ? { local: o.local } : {}),
            ...(store.residueMode !== undefined ? { residueMode: store.residueMode } : {}),
            notDone: residueStatus(store),
          }),
      }),
    // The list is a page of items; an item's detail is no page.
    (r) => ("items" in r ? length(r["items"]) : undefined),
    fit,
  );
  await keepRead(store, ctx, entry);
  return result;
}

/** The role restricted SQL's statements run as on `store`, where it has one. */
const readerOf = (store: TenantStore): { readonly reader?: SqlReader } => {
  const reader = sqlReaderOf(store);
  return reader === undefined ? {} : { reader };
};

/**
 * Reads `params` (a `SqlParams`) as `ctx.actor`: one restricted `SELECT` over the tables the call
 * can see. The statement timeout is `options.timeoutMs`, else the kernel's first value
 * (`SQL_TIMEOUT_MS`), and only on a store that enforces one. `options.fit` keeps the page to what
 * the caller can show: computed once more with that many rows as `max_rows`.
 */
export async function sql(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  options: {
    readonly timeoutMs?: number;
    readonly onDatabaseError?: (e: unknown) => void;
    readonly fit?: Fit;
    /** The providers of linked tables the deployment configures; none by default. */
    readonly linked?: LinkedProviders;
    /** The read origin, for a read the service makes for an Artifact (`SqlInput.origin`). */
    readonly origin?: ReadOrigin;
    /**
     * The read handed to the caller instead of kept: the caller keeps it (`keepRead`) once it
     * knows what its origin says (a save's trial run: the revision made, or 0 when none was).
     */
    readonly deferKeep?: (entry: ReadEntry) => void;
    /**
     * Told the tables the statement read, as the analysis bound them (an Artifact's evaluation,
     * 12-artifacts/03-evaluation «Results» `tables`); the result does not carry them.
     */
    readonly onTables?: (tables: readonly TableId[]) => void;
  } = {},
): Promise<SqlReadResult> {
  const timeoutMs =
    store.enforcesStatementTimeout === true ? (options.timeoutMs ?? SQL_TIMEOUT_MS) : undefined;
  const base = {
    actor: ctx.actor,
    task: ctx.task,
    now: ctx.now,
    visibility: ctx.visibility,
    read: newReadId(),
    ...(ctx.reads_unrecorded === true ? { readsUnrecorded: true as const } : {}),
    ...(options.origin !== undefined ? { origin: options.origin } : {}),
    ...(sessionRoleOf(store) !== undefined ? { role: sessionRoleOf(store) as string } : {}),
    ...readerOf(store),
  };
  // The linked tables it reads: named first, fetched outside any transaction, once each, then
  // the statement run with their rows, the definitions checked again (04-contract «Reading linked tables»).
  const refs = await store.read((tx) => sqlLinkedRefs(tx, { ...base, params }));
  const linked = await fetchSqlLinked(ctx, refs, options.linked ?? NO_LINKED_PROVIDERS);
  const { result, entry: kept } = await measured(
    store,
    params,
    async (tx, p) => {
      await linkedUnchanged(tx, { ...base, params }, refs, "sql");
      const out = await sqlInTx(tx, {
        ...base,
        params: p,
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        ...(options.onDatabaseError !== undefined
          ? { onDatabaseError: options.onDatabaseError }
          : {}),
        ...(refs.length > 0 ? { linked } : {}),
      });
      return { result: out.result, entry: { entry: out.entry, tables: out.tables } };
    },
    (r) => r.rows.length,
    options.fit,
    "max_rows",
  );
  const { entry, tables } = kept;
  if (options.deferKeep !== undefined) options.deferKeep(entry);
  else await keepRead(store, ctx, entry);
  options.onTables?.(tables);
  return result;
}

/**
 * Fetches each linked table a statement reads, once, outside any transaction (04-contract
 * «Reading linked tables»): its rows decoded and kept to the range asked, and what to say of the read.
 */
async function fetchSqlLinked(
  ctx: OpsContext,
  refs: readonly LinkedSqlRef[],
  providers: LinkedProviders,
): Promise<Map<string, LinkedSqlFetch>> {
  const linked = new Map<string, LinkedSqlFetch>();
  let rows = 0;
  let bytes = 0;
  for (const r of refs) {
    const asked: LinkedRange = {
      ...(r.range !== undefined ? { range: r.range } : {}),
      ...(r.defaultWindowHours !== undefined ? { defaultWindowHours: r.defaultWindowHours } : {}),
    };
    // Read for a derived table computed from it: too_large names that table too, as `query` of it
    // does (04-contract «Reading linked tables»; `too_large` in 04-contract-types).
    const forRule = r.derived !== undefined ? { derived: r.derived } : {};
    let f: LinkedFetch;
    try {
      f = await fetchLinked(ctx, r, asked, providers);
    } catch (e) {
      if (e instanceof ReadError && e.code === "too_large" && r.derived !== undefined)
        throw new ReadError("too_large", e.message, { ...(e.detail ?? {}), ...forRule } as never);
      throw e;
    }
    rows += f.rows.length;
    bytes += Buffer.byteLength(JSON.stringify(f.rows), "utf8");
    if (rows > SQL_LINKED_ROWS_MAX || bytes > SQL_LINKED_BYTES_MAX)
      throw new ReadError("too_large", "the linked tables' rows are over the statement's limits", {
        reason: "linked",
        table: `${r.slot.name}.${r.table.name}`,
        limit_rows: SQL_LINKED_ROWS_MAX,
        limit_bytes: SQL_LINKED_BYTES_MAX,
        ...forRule,
      } as never);
    let decoded: ReturnType<typeof decodeLinkedRows>;
    try {
      decoded = withinRange(
        r.table,
        decodeLinkedRows(r.table, f, r.slot.timezone),
        asked,
        r.slot.timezone,
      );
    } catch (e) {
      if (e instanceof LinkedRowShape) throw new LinkedResolutionMalformed("answer_shape");
      throw e;
    }
    linked.set(r.table.id, {
      cells: decoded.map((x) =>
        Object.fromEntries(Object.entries(x).map(([id, v]) => [`f_${id}`, cell(v)])),
      ),
      fetchedRows: f.rows.length,
      ...(r.window !== undefined ? { window: r.window } : {}),
      read: {
        table: `${r.slot.name}.${r.table.name}`,
        ...(r.range !== undefined ? { range: r.range } : {}),
        ...(r.defaultWindowHours !== undefined
          ? { default_window_hours: r.defaultWindowHours }
          : {}),
        ...(r.whole === true ? { whole: true } : {}),
        ...(f.filtered.length > 0 ? { filtered: f.filtered.map((x) => ({ ...x })) } : {}),
      },
    });
  }
  return linked;
}

/**
 * The linked tables a statement reads, named again in the read transaction that runs it, against
 * those fetched: a definition changed since the fetch is handle_expired (04-contract «Reading linked tables»).
 */
async function linkedUnchanged(
  tx: ReadTx,
  input: Parameters<typeof sqlLinkedRefs>[1],
  refs: readonly LinkedSqlRef[],
  param: string,
): Promise<void> {
  const now = await visibleSlots(tx, input.visibility);
  // The linked tables the statement reads now, against those fetched: a definition changed
  // since in a slot not otherwise checked can make it read one more (a derived table's rule
  // now reading a linked table): handle_expired as any definition changed after the fetch.
  if (refs.length > 0 || now.some((x) => x.compiled.tables.some((t) => t.kind === "linked"))) {
    const key = (x: readonly LinkedSqlRef[]) =>
      x
        .map((r) => `${r.slot.slot}/${r.table.id}${r.whole === true ? "/whole" : ""}`)
        .sort()
        .join(" ");
    const again = await sqlLinkedRefs(tx, input);
    if (key(again) !== key(refs))
      throw new ReadError("handle_expired", "a linked table's definition changed", {
        reason: "definition_changed",
        param,
      } as never);
  }
  if (refs.length > 0) {
    for (const r of refs) {
      const s = now.find((x) => x.slot === r.slot.slot);
      const t = s?.compiled.tables.find((x) => x.id === r.table.id);
      if (s === undefined || s.sv !== r.slot.sv || JSON.stringify(t) !== JSON.stringify(r.table))
        throw new ReadError("handle_expired", "a linked table's definition changed", {
          reason: "definition_changed",
          param,
        } as never);
    }
  }
}

/**
 * Reads `params` (a `LookupParams`) as `ctx.actor`: one table found from the words of `about`, and
 * the answer from it (04-contract §10 `lookup`). Its statements run as `sql` runs them, in one read
 * transaction, each under `sql`'s time limit and recorded as `sql` records it. `options.fit` keeps
 * the latest rows to what the caller can show: computed once more with that many as `rows`.
 */
export async function lookup(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  options: {
    readonly timeoutMs?: number;
    readonly onDatabaseError?: (e: unknown) => void;
    readonly fit?: Fit;
    /** The providers of linked tables the deployment configures; none by default. */
    readonly linked?: LinkedProviders;
  } = {},
): Promise<LookupReadResult> {
  const timeoutMs =
    store.enforcesStatementTimeout === true ? (options.timeoutMs ?? SQL_TIMEOUT_MS) : undefined;
  const input = {
    actor: ctx.actor,
    task: ctx.task,
    now: ctx.now,
    visibility: ctx.visibility,
    newRead: newReadId,
    ...(ctx.reads_unrecorded === true ? { readsUnrecorded: true as const } : {}),
    ...readerOf(store),
  };
  // A linked table taken, or a derived one whose rule reads one: the linked rows fetched first,
  // outside any transaction, as `sql` fetches them for the summary statement (the others read the
  // same table over the same range), then the statements run with them, the table and its
  // definition checked again (04-contract §10 `lookup` «Linked tables»).
  const statement = await store.read((tx) => lookupLinkedStatement(tx, { ...input, params }));
  const asSql =
    statement === undefined
      ? undefined
      : {
          actor: ctx.actor,
          task: ctx.task,
          now: ctx.now,
          visibility: ctx.visibility,
          read: newReadId(),
          params: { sql: statement.sql, params: statement.params },
        };
  const refs = asSql === undefined ? [] : await store.read((tx) => sqlLinkedRefs(tx, asSql));
  const linked =
    refs.length > 0
      ? await fetchSqlLinked(ctx, refs, options.linked ?? NO_LINKED_PROVIDERS)
      : undefined;
  const { result, entry } = await measured(
    store,
    params,
    async (tx, p) => {
      if (asSql !== undefined) {
        const again = await lookupLinkedStatement(tx, { ...input, params: p });
        if (again?.sql !== statement?.sql)
          throw new ReadError("handle_expired", "a linked table's definition changed", {
            reason: "definition_changed",
            param: "about",
          } as never);
        await linkedUnchanged(tx, asSql, refs, "about");
      }
      const out = await lookupInTx(tx, {
        ...input,
        params: p,
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        ...(options.onDatabaseError !== undefined
          ? { onDatabaseError: options.onDatabaseError }
          : {}),
        ...(linked !== undefined ? { linked } : {}),
      });
      return { result: out.result, entry: out.entries };
    },
    (r) => (r.status === "answered" && r.rows !== undefined ? r.rows.rows.length : undefined),
    options.fit,
    "rows",
  );
  await keepReads(store, ctx, entry);
  return result;
}

export { type SqlNames, UnknownVersion } from "../read/index.ts";

/**
 * SQL analysis (02-architecture §4, `analyzeSql`): the table and field IDs one restricted
 * statement resolves to, for what `ctx` sees; not executed, no read recorded. Refused as `sql`
 * refuses the statement. `at`: one slot bound at an earlier version (`analyzeSqlInTx`). For the
 * service only: it is no contract operation.
 */
export async function analyzeSql(
  store: TenantStore,
  ctx: OpsContext,
  input: {
    readonly sql: string;
    readonly paramCount: number;
    readonly at?: { readonly slot: SlotId; readonly sv: number };
  },
): Promise<SqlNames> {
  return store.read((tx) => analyzeSqlInTx(tx, { ...input, visibility: ctx.visibility }));
}

/**
 * The latest executed deletion of `slot` (02-architecture §4, `lastExecutedDeletion`): its
 * tombstone's `seq`, or undefined. For the service only: it is no contract operation.
 */
export async function lastExecutedDeletion(
  store: TenantStore,
  slot: SlotId,
): Promise<number | undefined> {
  return store.read((tx) => lastExecutedDeletionInTx(tx, slot));
}
