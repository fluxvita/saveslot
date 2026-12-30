// The reads of Artifacts (04-contract §18; 04-contract-types §10.2): `artifact.catalog`, `list`,
// `get`, `evaluate` and `health`. They need only `saveslot.read`; `evaluate`, `get` with
// `evaluate` or `check`, and `health` write the summary's `health`, which is not a change.
//
// Visibility (04-contract §18 «Visibility»): a connection sees an Artifact only when its slot is in
// the connection's range and not removed; what it cannot see and what does not exist are the same
// `not_found` (`artifact`), naming nothing. A user session sees every Artifact; one whose slot was
// removed is evaluated as `source_removed`. A slot a whole slot's deletion froze is answered as a
// removed one from the confirmation on (12-artifacts/04-lifecycle §2, §3): `liveSlot`.

import {
  type ArtifactSpec,
  atDefaults,
  BLOCK_TYPES,
  catalog,
  checkBindings,
  paramsFromQuery,
  queryParamName,
  queryPartChanged,
  type ResolvedParam,
  resolveParams,
  validateSpec,
} from "@fluxvita/saveslot-artifact";
import type {
  Actor,
  ArtifactEvaluation,
  ArtifactProblem,
  ArtifactRevisionEntry,
  ArtifactSummary,
  QueryOutcome,
  SlotName,
} from "@fluxvita/saveslot-contract";
import {
  actorsNow,
  analyzeSql,
  type Fit,
  lastExecutedDeletion,
  NothingKept,
  type OpsContext,
  readTail,
  type SlotState,
  slotState,
  tablesChangedAt,
  type VisibleSlot,
  visibleSlots,
} from "@fluxvita/saveslot-kernel";
import { type AppTx, withAppStorage } from "../app-storage.ts";
import type { ServedTenant } from "../callers.ts";
import { ContractError } from "../contract-error.ts";
import type { CursorKeys } from "../cursor.ts";
import { ARTIFACT_BUDGET_MS, type Evaluated, evaluateQueries } from "./evaluate.ts";
import {
  BASELINE_PURPOSE,
  ETAG_PURPOSE,
  hashKeyKnown,
  keyedHash,
  parseBaselines,
  resultsValue,
  sameHash,
} from "./hashes.ts";
import type { ArtifactSetting } from "./setting.ts";
import { publicStanding } from "./share-storage.ts";
import {
  countArtifacts,
  countRevisions,
  listArtifacts,
  readArtifact,
  readRevision,
  revisionsPage,
  revToken,
  type StoredArtifact,
  type StoredHealth,
  type StoredRevision,
  titleOf,
  writeHealth,
} from "./storage.ts";

type SlotId = `sl_${string}`;

/** One call of an Artifact read. */
export interface ArtifactCall {
  readonly tenant: ServedTenant;
  readonly ctx: OpsContext;
  /** A user session or a connection: what it sees, and whether it is given `stale`. */
  readonly principal: "user" | "connection";
  readonly cursors: CursorKeys;
  readonly params: Readonly<Record<string, unknown>>;
  /** Milliseconds, for the budget and the check interval; `performance.now` by default. */
  readonly clock?: () => number;
  /**
   * The user session's narrowed form, the web viewer's session (13-web-viewer/02-sessions §1): its
   * `update` and `restore` may change only the display part (04-contract §18).
   */
  readonly web?: true;
  /**
   * `artifact.get`: the Artifact's parameters as a query string gave them, `p.<name>` as written
   * and percent-decoded (05-surfaces «Endpoints», `GET /v1/artifacts/{id}`). Given by the surface
   * apart from the parameters, never by a caller: not one of the contract's parameters.
   */
  readonly queryParams?: Readonly<Record<string, string>>;
  readonly warn?: (event: string, fields: Readonly<Record<string, string>>) => void;
  /**
   * `artifact.list` and `artifact.get`: how many of the page's entries (the Artifacts, the
   * revisions) the caller keeps, measuring the result as the contract gives it (the kernel's
   * `Fit`; MCP's result budget, 05 §3); undefined keeps the page as it is. The next page starts at
   * the first not kept.
   */
  readonly fit?: Fit;
}

const REVISIONS_DEFAULT = 20;
const REVISIONS_MAX = 100;
const LIST_DEFAULT = 50;
const LIST_MAX = 200;

export const notFound = (reason: "artifact" | "revision" | "slot") =>
  new ContractError("not_found", `no such ${reason}`, { reason });
export const invalid = (param: string, reason: "malformed" | "unknown_block_type" = "malformed") =>
  new ContractError("invalid_argument", `${param} is not accepted here`, { reason, param });
/** A parameter the operation requires, not given (`missing`, 04-contract-types §9). */
export const missing = (param: string) =>
  new ContractError("invalid_argument", `${param} is required`, { reason: "missing", param });

/** ASCII letters in lower case: slot names are unique without ASCII case (04-contract §3). */
const foldAscii = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** `slot` as given: absent `missing`, not a non-empty string `malformed`. */
export function slotGiven(want: unknown): string {
  if (want === undefined) throw missing("slot");
  if (typeof want !== "string" || want === "") throw invalid("slot");
  return want;
}

/**
 * The visible slot `want` names, by its ID or by its name without ASCII case, as every operation
 * takes a slot.
 */
export function slotNamed(visible: readonly VisibleSlot[], want: string): VisibleSlot | undefined {
  const folded = foldAscii(want);
  return visible.find((v) => v.slot === want || foldAscii(v.name) === folded);
}

/** What of a call finding an Artifact and reading its tenant takes. */
export interface TenantCall extends Pick<ArtifactCall, "ctx" | "principal"> {
  readonly tenant: Pick<ServedTenant, "tenant" | "store" | "anchor" | "artifacts">;
}

export function settingOf(t: Pick<ServedTenant, "artifacts">): ArtifactSetting {
  const s = t.artifacts;
  if (s === undefined)
    throw new ContractError("unavailable", "Artifacts are not served here", { reason: "starting" });
  if (s.unavailable !== undefined)
    throw new ContractError("unavailable", "the application-layer storage cannot be used", {
      reason: "outdated",
    });
  return s;
}

/** The stored Spec as its source (key order kept) and as a checked Spec. */
export function specOf(text: string): { source: Record<string, unknown>; spec: ArtifactSpec } {
  const source = JSON.parse(text) as Record<string, unknown>;
  const r = validateSpec(source);
  if (!r.ok) throw new Error("a stored Spec does not validate");
  return { source, spec: r.spec };
}

/** Whether the caller's range holds `slot` (not whether the slot is there). */
function inRange(ctx: OpsContext, slot: string): boolean {
  return ctx.visibility.kind === "all" || ctx.visibility.slots.some((s) => s.slot === slot);
}

/** The caller's visible range narrowed to `slot` (12-artifacts/03-evaluation §2). */
export function narrowed(ctx: OpsContext, slot: string): OpsContext["visibility"] {
  if (ctx.visibility.kind === "all") return { kind: "scoped", slots: [{ slot: slot as SlotId }] };
  return { kind: "scoped", slots: ctx.visibility.slots.filter((s) => s.slot === slot) };
}

/** An Artifact as the caller may see it: its row, and its slot (undefined: removed, or frozen). */
export interface Seen {
  readonly artifact: StoredArtifact;
  readonly slot: SlotState | undefined;
}

/**
 * The slot `id` as Artifacts see it: undefined when it is removed, and when a whole slot's deletion
 * froze it, answered alike in its grace period and after it is carried out (04-lifecycle §2).
 */
export async function liveSlot(
  tx: Parameters<typeof slotState>[0],
  id: string,
): Promise<SlotState | undefined> {
  const state = await slotState(tx, id);
  return state?.frozen === false ? state : undefined;
}

/**
 * Whether the caller may see an Artifact on `slot` (04-contract §18 «Visibility»): a connection only
 * while the slot is there and not frozen, and in its range; the user always.
 */
export async function callerSees(c: ArtifactCall, slot: string): Promise<boolean> {
  if (c.principal !== "connection") return true;
  if (!inRange(c.ctx, slot)) return false;
  return (await c.tenant.store.read((tx) => liveSlot(tx, slot))) !== undefined;
}

export async function seen(
  c: TenantCall,
  s: Pick<ArtifactSetting, "role">,
  id: unknown,
): Promise<Seen> {
  if (id === undefined) throw missing("artifact");
  if (typeof id !== "string") throw invalid("artifact");
  // A string that is no Artifact's ID names none: the one answer, whatever it is.
  if (!/^ar_[0-9A-Za-z]{16}$/.test(id)) throw notFound("artifact");
  const found = await c.tenant.store.read(async (tx) => {
    const artifact = await withAppStorage(tx, s.role, (a) => readArtifact(a, id));
    return artifact === undefined
      ? undefined
      : { artifact, slot: await liveSlot(tx, artifact.slot) };
  });
  if (found === undefined) throw notFound("artifact");
  if (
    c.principal === "connection" &&
    (found.slot === undefined || !inRange(c.ctx, found.artifact.slot))
  )
    throw notFound("artifact");
  return found;
}

/**
 * The summary of `a` (04-contract-types §10.1). Its slot not live (frozen or removed), its health is
 * `source_removed` whatever is stored: answered as for a slot removed from the freezing on
 * (12-artifacts/04-lifecycle §2), the freezing's own marking of the stored health landed or not. Its
 * slot live again (a cancellation), the stored health, the latest conclusion.
 */
export async function summaryOf(
  c: ArtifactCall,
  s: ArtifactSetting,
  a: StoredArtifact,
  restores: number,
  actors?: ReadonlyMap<string, Actor>,
  names?: ReadonlyMap<string, string>,
): Promise<ArtifactSummary> {
  const who =
    actors?.get(a.updatedBy) ??
    (await c.tenant.store.read((tx) => actorsNow(tx, [a.updatedBy]))).get(a.updatedBy);
  // The slot's name now, not stored: it follows a rename, and a removed (or frozen) slot has none.
  const name =
    names !== undefined
      ? names.get(a.slot)
      : (await c.tenant.store.read((tx) => liveSlot(tx, a.slot)))?.name;
  return {
    id: a.id,
    slot: a.slot as SlotId,
    ...(name !== undefined ? { slot_name: name as SlotName } : {}),
    title: titleOf(a.spec),
    rev: a.rev,
    rev_token: revToken(a.rev, restores),
    updated_at: a.updatedAt,
    updated_by: who as Actor,
    health: name === undefined ? "source_removed" : a.health,
    ...(s.link !== undefined ? { link: s.link(a.id) } : {}),
  };
}

/** The Artifacts anyone with the link can open, told to the owner only. */
const anyoneOf = async (
  c: ArtifactCall,
  s: ArtifactSetting,
): Promise<ReadonlySet<string> | undefined> => {
  const named = c.principal === "user" ? await s.publicNamed?.() : undefined;
  if (named === undefined || named.length === 0) return undefined;
  return c.tenant.store.read((tx) => withAppStorage(tx, s.role, (a) => publicStanding(a, named)));
};

export const restoresOf = async (c: Pick<TenantCall, "tenant">): Promise<number> =>
  (await c.tenant.anchor.read(c.tenant.tenant)).restoreCount;

// --- artifact.catalog --------------------------------------------------------------------------

export function artifactCatalog(params: Readonly<Record<string, unknown>>): unknown {
  const type = params["block_type"];
  if (type !== undefined && typeof type !== "string") throw invalid("block_type");
  const r = catalog(type);
  // The kinds there are, so that the caller picks one (04-contract-types §9 `allowed_values`).
  if (r === undefined)
    throw new ContractError("invalid_argument", "block_type is not a kind of block", {
      reason: "unknown_block_type",
      param: "block_type",
      allowed_values: [...BLOCK_TYPES],
    });
  return r;
}

// --- artifact.list -----------------------------------------------------------------------------

/**
 * The page position a cursor carried (verified and unwrapped by the call), or undefined for the
 * first page; one not of this operation's form is refused (`invalid_argument` at `cursor`).
 */
function pagePosition(v: unknown, form: RegExp): string | undefined {
  if (v === undefined) return undefined;
  const m = typeof v === "string" ? form.exec(v) : null;
  if (m === null) throw invalid("cursor");
  return m[1] as string;
}

function limitOf(v: unknown, dflt: number, max: number): number {
  if (v === undefined) return dflt;
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1 || v > max) throw invalid("limit");
  return v;
}

export async function artifactList(c: ArtifactCall): Promise<unknown> {
  const s = settingOf(c.tenant);
  const limit = limitOf(c.params["limit"], LIST_DEFAULT, LIST_MAX);
  const after = pagePosition(c.params["position"], /^ar:(ar_[0-9A-Za-z]{16})$/);
  const restores = await restoresOf(c);
  const rows = await c.tenant.store.read(async (tx) => {
    // The slots whose Artifacts the caller lists: a connection those it sees (not removed).
    let slots: string[] | undefined =
      c.principal === "connection"
        ? (await visibleSlots(tx, c.ctx.visibility)).map((v) => v.slot)
        : undefined;
    if (c.params["slot"] !== undefined) {
      const want = slotGiven(c.params["slot"]);
      const hit = slotNamed(await visibleSlots(tx, c.ctx.visibility), want);
      // A user session may name a removed slot by ID: its Artifacts are still listed.
      const id = hit?.slot ?? (c.principal === "user" && want.startsWith("sl_") ? want : undefined);
      if (id === undefined) throw notFound("slot");
      slots = [id];
    }
    const { list, total } = await withAppStorage(tx, s.role, async (a) => ({
      list: await listArtifacts(a, {
        ...(slots !== undefined ? { slots } : {}),
        ...(after !== undefined ? { after } : {}),
        limit: limit + 1,
      }),
      total: await countArtifacts(a, slots !== undefined ? { slots } : {}),
    }));
    const names = new Map<string, string>();
    for (const id of new Set(list.map((x) => x.slot))) {
      const state = await liveSlot(tx, id);
      if (state !== undefined) names.set(id, state.name);
    }
    return {
      list,
      total,
      actors: await actorsNow(
        tx,
        list.map((x) => x.updatedBy),
      ),
      names,
    };
  });
  const page = rows.list.slice(0, limit);
  const anyone = await anyoneOf(c, s);
  const artifacts = await Promise.all(
    page.map(async (a) => ({
      ...(await summaryOf(c, s, a, restores, rows.actors, rows.names)),
      ...(anyone?.has(a.id) === true ? { public: true as const } : {}),
    })),
  );
  const last = page[page.length - 1];
  const out = {
    artifacts,
    // PageResult's total (04-contract-types): every one the caller lists, whatever the page.
    total: rows.total,
    ...(rows.list.length > limit && last !== undefined ? { next_position: `ar:${last.id}` } : {}),
  };
  // As many as the caller keeps; the next page from the first not kept.
  const keep = kept(c, out, artifacts.length);
  if (keep === undefined) return out;
  return { ...out, artifacts: artifacts.slice(0, keep), next_position: `ar:${page[keep - 1]?.id}` };
}

/**
 * How many of a page's `n` entries the caller's `fit` keeps, when fewer than all; undefined: all.
 * Keeping none is no page (the kernel's `NothingKept`, which the caller answers `too_large`).
 */
function kept(c: ArtifactCall, result: unknown, n: number): number | undefined {
  const keep = c.fit?.(result);
  if (keep === undefined || keep >= n) return undefined;
  if (keep < 1) throw new NothingKept();
  return keep;
}

// --- evaluation --------------------------------------------------------------------------------

/** The blocks that use each query: by its own `query`, `based_on`, or a body reference. */
function blocksOf(spec: ArtifactSpec): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (q: string, block: string) => {
    const l = out.get(q) ?? [];
    if (!l.includes(block)) l.push(block);
    out.set(q, l);
  };
  for (const b of spec.blocks) {
    const x = b as Record<string, unknown>;
    if (typeof x["query"] === "string") add(x["query"], b.id);
    if (Array.isArray(x["based_on"])) for (const q of x["based_on"]) add(String(q), b.id);
    if (typeof x["body"] === "string")
      for (const m of (x["body"] as string).matchAll(/(?<!\\)\{\{([a-z][a-z0-9_]{0,31})\./g))
        add(m[1] as string, b.id);
  }
  return out;
}

/** One evaluation of revision `rev` (`spec`) as the caller, its parameters checked first. */
async function evaluateAs(
  c: ArtifactCall,
  s: ArtifactSetting,
  found: Seen,
  rev: number,
  spec: ArtifactSpec,
  given: unknown,
): Promise<{
  params: Record<string, ResolvedParam>;
  evaluated: Evaluated | undefined;
  removed: boolean;
}> {
  const slot = found.slot;
  const timezone = slot?.timezone ?? "UTC";
  const r = resolveParams(spec, given, { timezone, at: c.ctx.now });
  if (!r.ok)
    throw new ContractError("invalid_argument", "a parameter is not accepted", {
      reason: "malformed",
      param: r.refusal.param,
    });
  if (slot === undefined) return { params: r.params, evaluated: undefined, removed: true };
  const evaluated = await evaluateQueries({
    store: c.tenant.store,
    ctx: { ...c.ctx, visibility: narrowed(c.ctx, slot.slot) },
    spec,
    params: r.params,
    origin: { artifact: found.artifact.id, rev },
    budgetMs: ARTIFACT_BUDGET_MS[s.mode],
    ...(c.tenant.linked !== undefined ? { linked: c.tenant.linked } : {}),
    ...(c.clock !== undefined ? { clock: c.clock } : {}),
    onDatabaseError: (e) =>
      c.warn?.("sql_database_error", {
        code: String((e as { code?: unknown } | null)?.code ?? ""),
      }),
  });
  return { params: r.params, evaluated, removed: false };
}

/**
 * The health of an evaluation at the defaults, and its problems (04-contract §18 «Health check»).
 * `stored`: the health to answer when nothing but failures of the moment (`retry_after`) was found,
 * which conclude nothing. Not a `source_removed`: left by a slot's deletion cancelled since, it says
 * nothing of the slot live now, and `getOnce` reads it as a slot gone.
 */
function healthOf(
  spec: ArtifactSpec,
  e: Evaluated | undefined,
  stored: StoredHealth,
): { health: StoredHealth; problems: ArtifactProblem[]; complete: boolean } {
  if (e === undefined) return { health: "source_removed", problems: [], complete: true };
  const users = blocksOf(spec);
  const problems: ArtifactProblem[] = [];
  for (const [name, f] of e.failures)
    problems.push({
      path: `/queries/${name}`,
      code: f.code as ArtifactProblem["code"],
      ...(f.code === "sql_rejected" && f.reason !== undefined
        ? { sql_reason: f.reason as ArtifactProblem["sql_reason"] }
        : f.code === "sql_timeout"
          ? { sql_reason: "timeout" as const }
          : {}),
      ...(f.code === "unavailable" && f.reason !== undefined
        ? { reason: f.reason as NonNullable<ArtifactProblem["reason"]> }
        : {}),
      ...(f.retry_after !== undefined ? { retry_after: f.retry_after } : {}),
      blocks: users.get(name) ?? [],
    });
  for (const name of e.skipped)
    problems.push({
      path: `/queries/${name}`,
      code: "trial_budget_exceeded",
      blocks: users.get(name) ?? [],
    });
  for (const d of checkBindings(spec, e.results)) {
    const m = /^\/blocks\/([0-9]+)/.exec(d.path);
    const block = m === null ? undefined : spec.blocks[Number(m[1])]?.id;
    problems.push({
      path: d.path,
      code: d.code as ArtifactProblem["code"],
      blocks: block !== undefined ? [block] : [],
    });
  }
  if (
    problems.length > 0 &&
    problems.every((p) => p.retry_after !== undefined) &&
    stored !== "source_removed"
  )
    return { health: stored, problems, complete: false };
  return {
    health: problems.length > 0 ? "broken" : "ok",
    problems,
    complete: e.skipped.length === 0,
  };
}

/** `blocks_meta`: when each insight was written; `stale` only to the owner's own session. */
async function blocksMeta(
  c: ArtifactCall,
  spec: ArtifactSpec,
  baselines: unknown,
  slot: string,
  e: Evaluated,
  defaults: boolean,
): Promise<ArtifactEvaluation["blocks_meta"]> {
  const stored = parseBaselines(baselines);
  const insights = spec.blocks.filter((b) => b.type === "insight");
  if (insights.length === 0) return undefined;
  const keys = c.cursors.derive(BASELINE_PURPOSE);
  let deletedAt: number | undefined | null = null;
  const meta: NonNullable<ArtifactEvaluation["blocks_meta"]> = {};
  for (const b of insights) {
    const base = stored[b.id];
    if (base === undefined) continue;
    let stale = false;
    const basedOn = (b as { based_on: string[] }).based_on;
    if (
      c.principal === "user" &&
      defaults &&
      base.hash !== undefined &&
      base.seq !== undefined &&
      basedOn.every((q) => e.results.has(q))
    ) {
      // A baseline computed before a deletion executed on the slot counts as absent (04-lifecycle §4).
      if (deletedAt === null)
        deletedAt = await lastExecutedDeletion(c.tenant.store, slot as SlotId);
      if (deletedAt === undefined || deletedAt <= base.seq)
        // A baseline whose key has been rotated out counts as absent: no stale.
        stale =
          hashKeyKnown(keys, base.hash) &&
          !sameHash(keys, base.hash, resultsValue(basedOn, e.results));
    }
    meta[b.id] = { written_at: base.written_at, ...(stale ? { stale: true as const } : {}) };
  }
  return Object.keys(meta).length > 0 ? meta : undefined;
}

/** A table of a slot's compiled schema. */
type CompiledTable = VisibleSlot["compiled"]["tables"][number];

/**
 * Whether reading `read` gives what the log alone decides: no linked table, and no derived table
 * computed at read time from the clock or from a linked table, at any depth of its rule's
 * dependencies (02-architecture K5). A table not found among `tables` counts as not.
 */
export function readsOnlyTheLog(
  tables: readonly CompiledTable[],
  read: readonly string[],
): boolean {
  const byId = new Map(tables.map((x) => [x.id as string, x]));
  const seenIds = new Set<string>();
  const ok = (id: string): boolean => {
    if (seenIds.has(id)) return true;
    seenIds.add(id);
    const x = byId.get(id);
    if (x === undefined || x.kind === "linked") return false;
    if (x.kind === "derived")
      return x.rule.time_dependency === "none" && x.rule.depends_on.every((d) => ok(d.table));
    return true;
  };
  return read.every(ok);
}

/**
 * Whether the owner's etag may come from the write position (12-artifacts/03-evaluation §7): the
 * result depends on the log alone. Not when a bound statement reads the evaluation instant in any
 * spelling `sql` takes, or a state table without a time clause, or a table `readsOnlyTheLog`
 * refuses; nor when a statement does not bind (its failure is the result's).
 */
async function followsTheLog(c: ArtifactCall, found: Seen, spec: ArtifactSpec): Promise<boolean> {
  const slot = found.slot;
  if (slot === undefined) return false;
  const ctx = { ...c.ctx, visibility: narrowed(c.ctx, slot.slot) };
  const tables = await c.tenant.store.read(
    async (tx) => (await visibleSlots(tx, ctx.visibility))[0]?.compiled.tables ?? [],
  );
  for (const q of Object.values(spec.queries) as { sql: string; args?: unknown[] }[]) {
    try {
      const names = await analyzeSql(c.tenant.store, ctx, {
        sql: q.sql,
        paramCount: q.args?.length ?? 0,
      });
      if (
        names.usesNow ||
        !readsOnlyTheLog(
          tables,
          names.tables.map((x) => x.table),
        )
      )
        return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Who is given when the tables read last changed (12-artifacts/03-evaluation «Results»,
 * `tables_changed_at`): a caller that can read them through `activity`. A kind of caller added
 * later is decided here; a viewer of a shared Artifact or of a public link is not given it.
 */
const GIVEN_TABLE_TIMES: Readonly<Record<ArtifactCall["principal"], boolean>> = {
  user: true,
  connection: true,
};

/**
 * What the owner's etag from the write position covers (12-artifacts/03-evaluation §7): the
 * revision, the parameters, the log's end, the restores, the day, and the referenced slot's
 * schema version. A change of schema alone (a display name, say) changes a query's column
 * definitions and not its rows: the version keeps "not modified" from being answered then, the
 * log's end aside.
 */
export function positionEtagValue(
  found: Seen,
  rev: number,
  params: Record<string, ResolvedParam>,
  restores: number,
  end: number,
  now: string,
): unknown[] {
  return [
    "position",
    found.artifact.id,
    rev,
    canonical(params),
    end,
    restores,
    localDay(now, found.slot?.timezone ?? "UTC"),
    found.slot?.sv ?? null,
  ];
}

/** The owner's etag from the write position: keyed over `positionEtagValue`. */
function positionEtag(
  c: ArtifactCall,
  found: Seen,
  rev: number,
  params: Record<string, ResolvedParam>,
  restores: number,
  end: number,
): string {
  return keyedHash(
    c.cursors.derive(ETAG_PURPOSE),
    positionEtagValue(found, rev, params, restores, end, c.ctx.now),
  );
}

/** Parameters with their names in order: the same values give the same key. */
const canonical = (params: Record<string, ResolvedParam>): [string, ResolvedParam][] =>
  Object.keys(params)
    .sort()
    .map((k) => [k, params[k] as ResolvedParam]);

/**
 * What is read before any query runs, so that a write after it moves the etag: for the owner,
 * whether the etag follows the log, and the log's end; when each table of the slot last changed.
 * The end and the times are of one transaction: a write in the etag and not in the times would
 * leave the page at the old time, every later check answered "not modified".
 */
type Position = {
  readonly follows: boolean;
  readonly end: number;
  readonly changed: ReadonlyMap<string, string>;
};
async function positionOf(
  c: ArtifactCall,
  found: Seen,
  slot: string,
  spec: ArtifactSpec,
): Promise<Position> {
  const { end, changed } = await c.tenant.store.read(async (tx) => ({
    end: (await readTail(tx))?.seq ?? 0,
    changed: GIVEN_TABLE_TIMES[c.principal]
      ? await tablesChangedAt(tx, slot)
      : new Map<string, string>(),
  }));
  return { follows: c.principal === "user" && (await followsTheLog(c, found, spec)), end, changed };
}

/** The latest of the times of `tables`; undefined when none of them has one. */
const latestOf = (
  tables: readonly string[],
  changed: ReadonlyMap<string, string>,
): string | undefined =>
  tables.reduce<string | undefined>((latest, id) => {
    const at = changed.get(id);
    return at !== undefined && (latest === undefined || at > latest) ? at : latest;
  }, undefined);

const localDay = (at: string, timezone: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(at));

/**
 * A query's outcome without the ranges read from linked tables, for the `etag`: a range ends at the
 * instant of the read where a table's event time is a moment, so that with it no two evaluations
 * would be the same. What the provider left out (`filtered`) stays.
 */
const withoutRanges = (q: QueryOutcome): QueryOutcome =>
  q.status !== "ok" || q.linked === undefined
    ? q
    : { ...q, linked: q.linked.map(({ range: _, ...rest }) => rest) };

/**
 * The etag from the result, but for the ranges read from linked tables: a connection's always
 * (12-artifacts/03-evaluation §7). `changedAt` is in it, so that the page's time does not stay at the
 * old one when a table changed and the results did not.
 */
const resultEtag = (
  c: ArtifactCall,
  id: string,
  rev: number,
  queries: Record<string, QueryOutcome>,
  changedAt: string | undefined,
) =>
  keyedHash(c.cursors.derive(ETAG_PURPOSE), [
    "result",
    id,
    rev,
    Object.fromEntries(Object.entries(queries).map(([name, q]) => [name, withoutRanges(q)])),
    changedAt ?? null,
  ]);

/**
 * How the slot stands once an evaluation of `found` ran, against how `found` read it before:
 * - `same`: as it was, live throughout, or gone (frozen or removed) at both;
 * - `went`: gone since;
 * - `back`: live now, but frozen at some point since `found` was read, the deletion cancelled
 *   (04-lifecycle §2): what the evaluation concluded may be of the frozen slot.
 */
type Standing = "same" | "went" | "back";
export function standing(found: Pick<Seen, "slot">, now: SlotState | undefined): Standing {
  if (now === undefined) return found.slot === undefined ? "same" : "went";
  return found.slot !== undefined && found.slot.lastFreeze === now.lastFreeze ? "same" : "back";
}

/** Thrown out of an evaluation whose slot came `back`: the call starts again (`onSlotAsItIs`). */
class SlotBack extends Error {
  override readonly name = "SlotBack";
}

/**
 * Runs `f`, a call from its first read on, again when the slot was frozen and its deletion
 * cancelled during it, so that the answer and the health stored are of the slot as it is, as a call
 * made a moment later would get them. Each run again takes a deletion confirmed or cancelled anew.
 */
async function onSlotAsItIs<T>(f: (again: boolean) => Promise<T>): Promise<T> {
  for (let again = false; ; again = true) {
    try {
      return await f(again);
    } catch (e) {
      if (!(e instanceof SlotBack)) throw e;
    }
  }
}

/**
 * Writes the health of revision `rev` when it is still the current one; a failure only logged. The
 * slot is looked at again in the same transaction: frozen or removed since the evaluation read it,
 * the health is `source_removed`, as its freezing or removal wrote (12-artifacts/04-lifecycle §2,
 * §3), not what queries failing on a slot gone concluded; frozen and live again since, nothing is
 * written. How the slot stands, as that transaction saw it; undefined when the write failed
 * (nothing seen).
 */
async function saveHealth(
  c: ArtifactCall,
  s: ArtifactSetting,
  found: Seen,
  health: StoredHealth,
): Promise<Standing | undefined> {
  const a = found.artifact;
  try {
    return await c.tenant.store.write(async (tx) => {
      const now = await liveSlot(tx, a.slot);
      const stands = standing(found, now);
      if (stands !== "back")
        await withAppStorage(tx, s.role, (x: AppTx) =>
          writeHealth(x, a.id, a.rev, now === undefined ? "source_removed" : health),
        );
      return stands;
    });
  } catch (e) {
    c.warn?.("artifact_health_not_written", {
      code: String((e as { code?: unknown } | null)?.code ?? "error"),
    });
  }
  return undefined;
}

/**
 * After an evaluation of `found`: whether its slot went (frozen or removed) during the call. The
 * health written when the evaluation gives one (`saveHealth`), the slot seen in its transaction;
 * otherwise (an evaluation that writes none: parameters other than the defaults, an older revision)
 * or when that write failed, the slot read once more after the queries. A slot gone before the call
 * began (`found.slot` undefined) and still gone was evaluated as gone already: false, nothing went
 * during it. Frozen and live again since `found` was read, the call starts again (`SlotBack`).
 */
async function slotWent(
  c: ArtifactCall,
  s: ArtifactSetting,
  found: Seen,
  health: StoredHealth | undefined,
): Promise<boolean> {
  const stands =
    (health !== undefined ? await saveHealth(c, s, found, health) : undefined) ??
    standing(found, await c.tenant.store.read((tx) => liveSlot(tx, found.artifact.slot)));
  if (stands === "back") throw new SlotBack();
  return stands === "went";
}

/** An evaluation of the current revision or `rev`, as `ArtifactEvaluation`, with what it found. */
async function evaluation(
  c: ArtifactCall,
  s: ArtifactSetting,
  found: Seen,
  revision: { rev: number; spec: string; baselines: unknown },
  given: unknown,
  restores: number,
  pre?: Position,
): Promise<{ result: ArtifactEvaluation; health?: StoredHealth }> {
  const { spec } = specOf(revision.spec);
  // Before the first query (a write after it moves the etag).
  const position =
    found.slot !== undefined
      ? (pre ?? (await positionOf(c, found, found.slot.slot, spec)))
      : undefined;
  const r = await evaluateAs(c, s, found, revision.rev, spec, given);
  const defaults = atDefaults(spec, r.params);
  const queries: Record<string, QueryOutcome> =
    r.evaluated?.queries ??
    Object.fromEntries(
      Object.keys(spec.queries).map((q) => [q, { status: "source_removed" as const }]),
    );
  const changedAt =
    position !== undefined ? latestOf(r.evaluated?.tables ?? [], position.changed) : undefined;
  const etag =
    // A retry may complete even without a write. Only a full evaluation can skip the next read.
    position?.follows === true && Object.values(queries).every((q) => q.status === "ok")
      ? positionEtag(c, found, revision.rev, r.params, restores, position.end)
      : resultEtag(c, found.artifact.id, revision.rev, queries, changedAt);
  const meta =
    r.evaluated === undefined || found.slot === undefined
      ? undefined
      : await blocksMeta(c, spec, revision.baselines, found.slot.slot, r.evaluated, defaults);
  const result: ArtifactEvaluation = {
    artifact: found.artifact.id,
    rev: revision.rev,
    at: c.ctx.now,
    params: r.params as ArtifactEvaluation["params"],
    sv: found.slot?.sv ?? 0,
    ...(found.slot !== undefined ? { timezone: found.slot.timezone } : {}),
    etag,
    queries,
    ...(r.evaluated !== undefined && r.evaluated.tables.length > 0
      ? { tables: [...r.evaluated.tables] }
      : {}),
    ...(changedAt !== undefined ? { tables_changed_at: changedAt } : {}),
    ...(meta !== undefined ? { blocks_meta: meta } : {}),
  };
  // Health is written by an evaluation of the current revision at the defaults, within the budget.
  if (defaults && revision.rev === found.artifact.rev) {
    const h = healthOf(spec, r.evaluated, found.artifact.health);
    if (h.complete) return { result, health: h.health };
  }
  return { result };
}

// --- artifact.evaluate -------------------------------------------------------------------------

export const artifactEvaluate = (c: ArtifactCall): Promise<unknown> =>
  onSlotAsItIs((again) => evaluateOnce(c, again));

/** `again`: the same call run again (`onSlotAsItIs`), its check interval taken already. */
async function evaluateOnce(c: ArtifactCall, again: boolean): Promise<unknown> {
  const s = settingOf(c.tenant);
  const found = await seen(c, s, c.params["artifact"]);
  const restores = await restoresOf(c);
  const ifNoneMatch = c.params["if_none_match"];
  let pre: Position | undefined;
  if (ifNoneMatch !== undefined) {
    if (typeof ifNoneMatch !== "string") throw invalid("if_none_match");
    const { spec } = specOf(found.artifact.spec);
    const p = resolveParams(spec, c.params["params"], {
      timezone: found.slot?.timezone ?? "UTC",
      at: c.ctx.now,
    });
    if (!p.ok)
      throw new ContractError("invalid_argument", "a parameter is not accepted", {
        reason: "malformed",
        param: p.refusal.param,
      });
    // Counted by the parameters as resolved: the defaults given or left out, in any key order, alike.
    const key = JSON.stringify([
      c.tenant.tenant,
      c.ctx.actor,
      found.artifact.id,
      canonical(p.params),
    ]);
    const wait = again
      ? undefined
      : s.intervals.take(key, (c.clock ?? (() => performance.now()))());
    if (wait !== undefined)
      throw new ContractError("rate_limited", "checked too soon", {
        reason: "min_interval",
        retry_after: wait,
      });
    // The owner: nothing run when the write position says nothing changed.
    if (c.principal === "user" && found.slot !== undefined) {
      pre = await positionOf(c, found, found.slot.slot, spec);
      if (pre.follows) {
        const etag = positionEtag(c, found, found.artifact.rev, p.params, restores, pre.end);
        if (etag === ifNoneMatch) return { not_modified: true, etag };
      }
    }
  }
  let e = await evaluation(c, s, found, found.artifact, c.params["params"], restores, pre);
  // Its slot gone meanwhile: answered as a call made a moment later is (see `check`), whether the
  // evaluation writes the health or not.
  if (await slotWent(c, s, found, e.health)) {
    if (c.principal === "connection") throw notFound("artifact");
    e = await evaluation(
      c,
      s,
      { ...found, slot: undefined },
      found.artifact,
      c.params["params"],
      restores,
    );
  }
  if (ifNoneMatch !== undefined && e.result.etag === ifNoneMatch)
    return { not_modified: true, etag: e.result.etag };
  return e.result;
}

// --- artifact.health ---------------------------------------------------------------------------

/** A health check's answer, and whether it is a conclusion (every query reached in the budget). */
interface Checked {
  readonly answer: { health: StoredHealth; problems?: ArtifactProblem[] };
  readonly concluded: boolean;
}

async function check(c: ArtifactCall, s: ArtifactSetting, found: Seen): Promise<Checked> {
  const { spec } = specOf(found.artifact.spec);
  const r = await evaluateAs(c, s, found, found.artifact.rev, spec, undefined);
  const h = healthOf(spec, r.evaluated, found.artifact.health);
  // Its slot gone meanwhile (frozen or removed: seen in the transaction that wrote the health, or,
  // with no complete conclusion to write, read again after the queries): the answer is that check's,
  // as a call made a moment later would get it, not what queries on a slot gone concluded.
  if (await slotWent(c, s, found, h.complete ? h.health : undefined))
    return { answer: slotGoneHealth(c), concluded: true };
  return {
    answer: { health: h.health, ...(h.problems.length > 0 ? { problems: h.problems } : {}) },
    concluded: h.complete,
  };
}

/**
 * The health of an Artifact whose slot went during the call (04-lifecycle §2, §3): a connection no
 * longer sees it; the user session is told `source_removed`.
 */
function slotGoneHealth(c: ArtifactCall): { health: StoredHealth } {
  if (c.principal === "connection") throw notFound("artifact");
  return { health: "source_removed" };
}

export async function artifactHealth(c: ArtifactCall): Promise<unknown> {
  const s = settingOf(c.tenant);
  return onSlotAsItIs(
    async () => (await check(c, s, await seen(c, s, c.params["artifact"]))).answer,
  );
}

// --- artifact.get ------------------------------------------------------------------------------

/**
 * The parameters of `artifact.get`'s evaluation: the contract's `params`, or those of a query
 * string (`ArtifactCall.queryParams`, given by the surface apart from the parameters) read by each
 * parameter's kind in the revision shown. Those of a query string only with `evaluate`, and never
 * with `params` as well; refused as a body's are, with the same reason.
 */
function paramsGiven(c: ArtifactCall, specText: string): unknown {
  const texts = c.queryParams;
  if (texts === undefined) return c.params["params"];
  if (c.params["params"] !== undefined) throw queryParamsRefused(texts);
  const r = paramsFromQuery(specOf(specText).spec, texts);
  if (!r.ok)
    // As a body's refusal is answered (`resolveParams`): `malformed`, the contract having no
    // reason of its own for a name the Spec does not declare.
    throw new ContractError("invalid_argument", "a parameter is not accepted", {
      reason: "malformed",
      param: r.refusal.param,
    });
  return r.params;
}

/** The query string's parameters refused, given without `evaluate` or with `params` as well. */
function queryParamsRefused(texts: Readonly<Record<string, string>>): ContractError {
  return new ContractError("invalid_argument", "parameters are given only with evaluate", {
    reason: "malformed",
    param: `p.${Object.keys(texts)[0] ?? ""}`,
  });
}

/** A refusal of a parameter given in a query string named as that names it (`p.<name>`). */
async function asQueryParams<T>(c: ArtifactCall, f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (
      c.queryParams !== undefined &&
      e instanceof ContractError &&
      e.code === "invalid_argument" &&
      typeof e.detail["param"] === "string"
    )
      throw new ContractError(e.code, e.message, {
        ...e.detail,
        param: queryParamName(e.detail["param"]),
      });
    throw e;
  }
}

export const artifactGet = (c: ArtifactCall): Promise<unknown> => onSlotAsItIs(() => getOnce(c));

async function getOnce(c: ArtifactCall): Promise<unknown> {
  const s = settingOf(c.tenant);
  for (const k of ["evaluate", "check"])
    if (c.params[k] !== undefined && typeof c.params[k] !== "boolean") throw invalid(k);
  // Parameters are an evaluation's: without `evaluate` they are refused, before anything is read
  // (04-contract §18 «Parameters»), whichever surface gave them. An empty object gives none, so
  // nothing would go unused: it is taken as no parameters.
  if (c.params["evaluate"] !== true) {
    const given = c.params["params"];
    const none =
      given !== null &&
      typeof given === "object" &&
      !Array.isArray(given) &&
      Object.keys(given).length === 0;
    if (given !== undefined && !none)
      throw new ContractError("invalid_argument", "params are given only with evaluate", {
        reason: "malformed",
        param: "params",
      });
    if (c.queryParams !== undefined) throw queryParamsRefused(c.queryParams);
  }
  const found = await seen(c, s, c.params["artifact"]);
  const restores = await restoresOf(c);
  const limit = limitOf(c.params["limit"], REVISIONS_DEFAULT, REVISIONS_MAX);
  const at = pagePosition(c.params["position"], /^rev:([1-9][0-9]{0,15})$/);
  const before = at === undefined ? undefined : Number(at);
  const wanted = c.params["rev"];
  if (
    wanted !== undefined &&
    (typeof wanted !== "number" || !Number.isSafeInteger(wanted) || wanted < 1)
  )
    throw invalid("rev");
  const { revision, page, total, actors } = await c.tenant.store.read(async (tx) => {
    const got = await withAppStorage(tx, s.role, async (a) => ({
      revision:
        wanted === undefined || wanted === found.artifact.rev
          ? undefined
          : wanted > found.artifact.rev
            ? null
            : ((await readRevision(a, found.artifact.id, wanted as number)) ?? null),
      page: await revisionsPage(a, found.artifact.id, {
        ...(before !== undefined ? { before } : {}),
        limit: limit + 1,
      }),
      total: await countRevisions(a, found.artifact.id),
    }));
    return {
      ...got,
      actors: await actorsNow(tx, [found.artifact.updatedBy, ...got.page.map((r) => r.principal)]),
    };
  });
  if (revision === null) throw notFound("revision");
  const shown: StoredRevision | StoredArtifact = revision ?? found.artifact;
  const listed = page.slice(0, limit);
  // Each revision's query part against the current revision's, as a web session's restore judges
  // it (`queryPartChanged`, the one test of the two): a Spec that does not parse is not the same.
  const parsed = (text: string): object | undefined => {
    try {
      const v: unknown = JSON.parse(text);
      return v !== null && typeof v === "object" ? v : undefined;
    } catch {
      return undefined;
    }
  };
  const current = parsed(found.artifact.spec);
  const revisions: ArtifactRevisionEntry[] = listed.map((r) => {
    const spec = parsed(r.spec);
    return {
      rev: r.rev,
      rev_token: revToken(r.rev, restores),
      at: r.at,
      actor: actors.get(r.principal) as Actor,
      ...(r.note !== null ? { note: r.note } : {}),
      queries_same: current !== undefined && spec !== undefined && !queryPartChanged(spec, current),
    };
  });
  const last = listed[listed.length - 1];
  const out: Record<string, unknown> = {
    // Built below, once it is known whether the slot went during the call; first in the answer.
    artifact: undefined,
    spec: specOf(shown.spec).source,
    revisions,
    // PageResult's total (04-contract-types): every revision it keeps, whatever the page.
    total,
    ...(page.length > limit && last !== undefined ? { next_position: `rev:${last.rev}` } : {}),
  };
  const given = paramsGiven(c, shown.spec);
  // Whether the slot went during the call (frozen or removed): then the whole answer is as a call a
  // moment later would get it, the evaluation, the health and the summary alike.
  let went = false;
  // The health this call concluded of the current revision, the one the summary is of, written or
  // not (04-contract §18 «Health check»).
  let concluded: StoredHealth | undefined;
  const gone: Seen = { ...found, slot: undefined };
  const shownRevision = { rev: shown.rev, spec: shown.spec, baselines: shown.baselines };
  const evaluate = (f: Seen) =>
    asQueryParams(c, () => evaluation(c, s, f, shownRevision, given, restores));
  if (c.params["evaluate"] === true) {
    let e = await evaluate(found);
    // Whether the evaluation writes the health or not (see `slotWent`).
    if (await slotWent(c, s, found, e.health)) {
      if (c.principal === "connection") throw notFound("artifact");
      went = true;
      e = await evaluate(gone);
    }
    concluded = e.health;
    out["evaluation"] = e.result;
  }
  if (c.params["check"] === true) {
    // Its slot known gone already: not checked again on it.
    const { answer: h, concluded: complete } = await check(c, s, went ? gone : found);
    if (complete) concluded = h.health;
    // `check` answers a slot gone during it so (`slotGoneHealth`); the evaluation given before it
    // is then given again as the slot gone.
    if (!went && found.slot !== undefined && h.health === "source_removed") {
      went = true;
      if (c.params["evaluate"] === true) out["evaluation"] = (await evaluate(gone)).result;
    }
    out["health"] = h.health;
    if (h.problems !== undefined) out["problems"] = h.problems;
  }
  // The summary with its slot as `seen` read it (no second read for the name), or gone when it went
  // during the call: as the rest of the answer, no slot name and `source_removed` (`summaryOf`).
  const isPublic = (await anyoneOf(c, s))?.has(found.artifact.id) === true;
  const summary = await summaryOf(
    c,
    s,
    concluded === undefined ? found.artifact : { ...found.artifact, health: concluded },
    restores,
    actors,
    new Map(
      !went && found.slot !== undefined ? [[found.slot.slot as string, found.slot.name]] : [],
    ),
  );
  out["artifact"] = isPublic ? { ...summary, public: true } : summary;
  // The revisions are the page: as many as the caller keeps, the earlier ones on the next page.
  const keep = kept(c, out, revisions.length);
  if (keep === undefined) return out;
  return {
    ...out,
    revisions: revisions.slice(0, keep),
    next_position: `rev:${listed[keep - 1]?.rev}`,
  };
}
