// The writes of Artifacts (04-contract §18 «Writes»; 04-contract-types §10.3; 12-artifacts/04-lifecycle):
// `artifact.create`, `update`, `restore` and `delete`, with `saveslot.artifact`.
//
// Saving (create, update, restore) validates in four steps (01-spec-format «Validation»): the
// structure and the references (the `artifact` package), the trial run as the caller (an
// evaluation, ./evaluate.ts), and the bindings against the trial run's columns. Any error leaves
// the existing revision as it was. The trial run's reads carry the read origin with `trial`; their
// `rev` is the revision the save made, or 0 when it made none, so they are kept only once that is
// known (03-evaluation §6).
//
// A change carries `base_rev`, a revision token: the check and the change are in one transaction
// that holds the lock on the Artifact's row (`artifact_outdated` otherwise). Idempotency is kept
// in `artifact_requests`, with no text: a replay's receipt is rebuilt from the current state.

import { createHash } from "node:crypto";
import {
  type ArtifactSpec,
  applyPatch,
  checkBindings,
  parseSpecSource,
  queryPartChanged,
  resolveParams,
  type SpecDetail,
  type SpecWarning,
  specWarnings,
  trialWarnings,
  validateSpec,
} from "@fluxvita/saveslot-artifact";
import {
  canonicalize,
  JcsError,
  type JcsValue,
  keepRead,
  type OpsContext,
  type ReadEntry,
  randomCrockford,
  readTail,
  visibleSlots,
} from "@fluxvita/saveslot-kernel";
import { APP_SCHEMA, type AppTx, withAppStorage } from "../app-storage.ts";
import { ContractError, lostConnectionOf } from "../contract-error.ts";
import { label } from "../label.ts";
import { ARTIFACT_BUDGET_MS, type Evaluated, evaluateQueries } from "./evaluate.ts";
import {
  BASELINE_PURPOSE,
  keyedHash,
  parseBaselines,
  resultsValue,
  type StoredBaseline,
} from "./hashes.ts";
import {
  type ArtifactCall,
  callerSees,
  inRange,
  invalid,
  type liveSlot,
  liveSources,
  missing,
  narrowed,
  notFound,
  restoresOf,
  type Seen,
  seen,
  settingOf,
  slotGiven,
  slotNamed,
  summaryOf,
} from "./reads.ts";
import type { ArtifactSetting } from "./setting.ts";
import {
  type Bindings,
  readArtifact,
  readRevision,
  revToken,
  type StoredArtifact,
} from "./storage.ts";

const S = APP_SCHEMA;

/** Artifacts a tenant may hold (12-artifacts/03-evaluation §9). */
export const ARTIFACTS_MAX = 200;
/** Revisions kept of each Artifact (04-lifecycle §1). */
export const REVISIONS_KEPT = 100;
/** A revision note's length, in code points. */
export const NOTE_MAX = 200;
const MARKERS = ["<untrusted-data-", "</untrusted-data-"];

/** What a save's caller gives besides the parameters: the Spec's text as an HTTP body held it. */
export interface WriteExtras {
  /** The JSON text of `spec` as received (stored as it is, 01-spec-format §1); absent: serialized once. */
  readonly specText?: string;
  /** `artifact.get`: the Artifact's parameters of the query string (`ArtifactCall.queryParams`). */
  readonly queryParams?: Readonly<Record<string, string>>;
}

const failed = (details: readonly SpecDetail[]) =>
  new ContractError("validation_failed", "the Spec does not validate", {
    reason: "artifact",
    details: details.map((d) => ({ ...d })),
  });

const outdated = (a: StoredArtifact, restores: number) =>
  new ContractError("artifact_outdated", "base_rev is not the current revision", {
    current_rev: a.rev,
    current_rev_token: revToken(a.rev, restores),
  });

// --- idempotency -------------------------------------------------------------------------------

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** A request's key, its content's hash and its window (04-contract §14, §18 «Writes»). */
interface RequestKey {
  readonly key: string;
  readonly hash: string;
  readonly expiresAt: string;
  /**
   * The key and hash computed for the same request before 0.5.2, over `JSON.stringify` and not JCS: a
   * request recorded before the upgrade and sent again within its window still replays, and is not
   * refused as `idempotency_key_reuse` (nor, without a key, carried out twice). The longest window
   * is a day, so this can go in the next minor version.
   */
  readonly before: { readonly key: string; readonly hash: string };
}

/**
 * The request content in its canonical form (JCS, 04-contract §14 «Normalization»), so that the
 * same request written with its members in another order is the same request. A value JCS cannot
 * take (a lone surrogate in a patch, say) is the parameter's that holds it, `malformed`.
 */
function canonical(content: Readonly<Record<string, unknown>>): string {
  try {
    return canonicalize(content as JcsValue);
  } catch (e) {
    if (!(e instanceof JcsError)) throw e;
    const param = /^\$\.([a-z_]+)/.exec(e.message)?.[1];
    throw invalid(param !== undefined && Object.hasOwn(content, param) ? param : "spec");
  }
}

function requestKeyOf(
  ctx: OpsContext,
  params: Readonly<Record<string, unknown>>,
  content: Readonly<Record<string, unknown>>,
): RequestKey {
  const text = canonical(content);
  const hash = sha256(text);
  const beforeHash = sha256(JSON.stringify(content));
  // Checked as every operation's (04-contract «Idempotency»).
  const given = label(params, "idempotency_key");
  if (given !== undefined) {
    // The key's hash, not the key: a record holds no text the caller wrote (02-architecture §8).
    const key = `k:${sha256(given)}`;
    return {
      key,
      hash,
      expiresAt: new Date(Date.parse(ctx.now) + ctx.idempotency_key_window).toISOString(),
      before: { key, hash: beforeHash },
    };
  }
  return {
    key: `r:${sha256(canonicalize([ctx.task, text]))}`,
    hash,
    expiresAt: new Date(Date.parse(ctx.now) + ctx.idempotency_window).toISOString(),
    before: { key: `r:${sha256(JSON.stringify([ctx.task, content]))}`, hash: beforeHash },
  };
}

interface Recorded {
  readonly artifact: string;
  readonly rev: number;
  readonly revToken: string;
  readonly revisionsDeleted: number | null;
}

/**
 * The record of `key` (or of the key computed before 0.5.2, `before`) still in its window; a key reused
 * with other content refused.
 */
async function recordOf(a: AppTx, ctx: OpsContext, k: RequestKey): Promise<Recorded | undefined> {
  const r = await a.query<{
    request_key: string;
    request_hash: string;
    artifact_id: string;
    rev: number | string;
    rev_token: string;
    revisions_deleted: number | string | null;
  }>(
    `SELECT request_key, request_hash, artifact_id, rev, rev_token, revisions_deleted
       FROM ${S}.artifact_requests
      WHERE caller = $1 AND request_key IN ($2, $3) AND expires_at > $4`,
    [ctx.actor, k.key, k.before.key, ctx.now],
  );
  const row = r.rows.find((x) => x.request_key === k.key) ?? r.rows[0];
  if (row === undefined) return undefined;
  if (row.request_hash !== k.hash && row.request_hash !== k.before.hash)
    throw new ContractError(
      "invalid_argument",
      "the idempotency key was used for another request",
      {
        reason: "idempotency_key_reuse",
        param: "idempotency_key",
      },
    );
  return {
    artifact: row.artifact_id,
    rev: Number(row.rev),
    revToken: row.rev_token,
    revisionsDeleted: row.revisions_deleted === null ? null : Number(row.revisions_deleted),
  };
}

/** Records a successful request (no text); one past its window under the same key goes first. */
async function record(
  a: AppTx,
  ctx: OpsContext,
  k: RequestKey,
  r: { artifact: string; rev: number; revToken: string; revisionsDeleted?: number },
): Promise<void> {
  await a.query(
    `DELETE FROM ${S}.artifact_requests WHERE caller = $1 AND request_key = $2 AND expires_at <= $3`,
    [ctx.actor, k.key, ctx.now],
  );
  await a.query(`INSERT INTO ${S}.artifact_requests VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [
    ctx.actor,
    k.key,
    k.hash,
    k.expiresAt,
    r.artifact,
    r.rev,
    r.revToken,
    r.revisionsDeleted ?? null,
  ]);
}

/** The request key found recorded inside the write's transaction: another call did it first. */
class KeyTaken extends Error {
  override readonly name = "KeyTaken";
}

/**
 * Whether `e` is the request key taken by another call: found recorded in the transaction, or the
 * unique constraint of `artifact_requests` (not another table's: a revision number taken is a
 * concurrent save, answered by the `base_rev` check, never replayed).
 */
const raced = (e: unknown): boolean => {
  if (e instanceof KeyTaken) return true;
  const x = e as { code?: unknown; sqlState?: unknown; constraint?: unknown } | null;
  return (
    (x?.sqlState === "23505" || x?.code === "23505") && x?.constraint === "artifact_requests_pkey"
  );
};

/**
 * Runs `once` and, when it lost the race on its request key to another process, once more: the
 * second run finds that process's record and replays it (04-lifecycle §1 «Concurrency»).
 */
async function onceKeyed<T>(once: () => Promise<T>): Promise<T> {
  try {
    return await once();
  } catch (e) {
    if (!raced(e)) throw e;
    return once();
  }
}

/**
 * Whether request key `k` is recorded, read in the saving transaction `tx`: checked before anything
 * else there, so that a request sent twice at once gets one answer, the first one's (04-contract
 * §14), whatever happened to the slot meanwhile.
 */
const keyRecorded = (
  tx: Parameters<typeof liveSlot>[0] & AppTx,
  s: ArtifactSetting,
  c: ArtifactCall,
  k: RequestKey,
) => withAppStorage(tx, s.role, async (a) => (await recordOf(a, c.ctx, k)) !== undefined);

/** A replayed write's receipt, rebuilt from the current state (04-contract-types §10.3). */
async function replayed(c: ArtifactCall, s: ArtifactSetting, r: Recorded): Promise<unknown> {
  const restores = await restoresOf(c);
  const now = await c.tenant.store.read((tx) =>
    withAppStorage(tx, s.role, (a) => readArtifact(a, r.artifact)),
  );
  // As any read of it: an Artifact a connection no longer sees (its slot frozen or removed since,
  // or out of its range) is not found, not handed back by the request sent again.
  if (now !== undefined && !(await callerSees(c, now.sources))) throw notFound("artifact");
  const ref = { id: r.artifact, rev: r.rev, rev_token: r.revToken };
  if (r.revisionsDeleted !== null)
    return { artifact: ref, revisions: r.revisionsDeleted, replayed: true };
  return {
    artifact: now === undefined ? ref : await summaryOf(c, s, now, restores),
    rev: r.rev,
    replayed: true,
  };
}

// --- the Spec, the note --------------------------------------------------------------------------

/** The Spec as stored text and as a checked Spec: steps 1 and 2. */
function specText(c: ArtifactCall, x: WriteExtras): string {
  if (x.specText !== undefined) return x.specText;
  const spec = c.params["spec"];
  if (spec === undefined) throw missing("spec");
  return JSON.stringify(spec);
}

function checked(text: string): ArtifactSpec {
  const parsed = parseSpecSource(text);
  if (!parsed.ok) throw failed(parsed.details);
  const r = validateSpec(parsed.value);
  if (!r.ok) throw failed(r.details);
  return r.spec;
}

/** The revision note: a string of at most 200 code points; no boundary marks (`untrusted_marker`). */
function noteOf(v: unknown): string | null {
  if (v === undefined) return null;
  if (typeof v !== "string" || [...v].length > NOTE_MAX || !v.isWellFormed()) throw invalid("note");
  if (MARKERS.some((m) => v.includes(m)))
    throw failed([{ path: "/note", code: "untrusted_marker" }]);
  return v;
}

/** `base_rev`: a revision token. */
function baseRevOf(v: unknown): string {
  if (v === undefined) throw missing("base_rev");
  if (typeof v !== "string" || !/^[1-9][0-9]*\.[0-9]+$/.test(v)) throw invalid("base_rev");
  return v;
}

// --- the trial run -------------------------------------------------------------------------------

interface Trial {
  readonly evaluated: Evaluated;
  /** The log's end when the trial run began: the position its baselines are computed at. */
  readonly seq: number;
  readonly warnings: SpecWarning[];
  /**
   * Keeps the trial's reads, their origin naming revision `rev` (0: none was made); never throws
   * (a read not kept is logged, `trial_read_not_kept`).
   */
  keep(rev: number): Promise<void>;
}

/**
 * Step 3 and 4: the trial run as the caller, on the slot, with the parameters' defaults, then the
 * bindings. A query that failed is `query_failed` (with its `sql_reason`, `line`); one not run in
 * the budget is `trial_budget_exceeded` at the first such. The reads are kept with `rev` 0 when the
 * save is refused here; otherwise by the caller once the save is done.
 */
async function trial(
  c: ArtifactCall,
  s: ArtifactSetting,
  o: {
    readonly artifact: string;
    readonly rev: number;
    readonly slot: { slot: string; timezone: string };
    readonly sources: string[];
    readonly expected?: Bindings;
    readonly changedQueries?: ReadonlySet<string>;
    readonly spec: ArtifactSpec;
  },
): Promise<Trial> {
  const reads: ReadEntry[] = [];
  // Never changes the operation's answer: a failure is logged, the rest kept all the same.
  // The web viewer's session leaves no read record: its context says so (`reads_unrecorded`), and
  // `keepRead` keeps none of its reads (13-web-viewer/02-sessions §1).
  const keep = async (rev: number) => {
    for (const e of reads.splice(0))
      try {
        await keepRead(c.tenant.store, c.ctx, {
          ...e,
          ...(e.origin !== undefined ? { origin: { ...e.origin, rev } } : {}),
        } as ReadEntry);
      } catch (x) {
        c.warn?.("trial_read_not_kept", {
          code: String((x as { code?: unknown } | null)?.code ?? (x as Error)?.name ?? "error"),
        });
      }
  };
  const params = resolveParams(o.spec, undefined, { timezone: o.slot.timezone, at: c.ctx.now });
  if (!params.ok) throw new Error("a Spec's defaults do not resolve");
  const seq = await c.tenant.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
  let evaluated: Evaluated;
  try {
    evaluated = await evaluateQueries({
      store: c.tenant.store,
      ctx: { ...c.ctx, visibility: narrowed(c.ctx, o.sources) },
      ...(o.sources.length > 1 ? { bindings: o.expected ?? null } : {}),
      ...(o.changedQueries ? { changedQueries: o.changedQueries } : {}),
      spec: o.spec,
      params: params.params,
      origin: { artifact: o.artifact, rev: o.rev, trial: true },
      budgetMs: ARTIFACT_BUDGET_MS[s.mode],
      ...(c.tenant.linked !== undefined ? { linked: c.tenant.linked } : {}),
      ...(c.clock !== undefined ? { clock: c.clock } : {}),
      deferReads: (e) => reads.push(e),
    });
  } catch (e) {
    await keep(0);
    throw e;
  }
  const details: SpecDetail[] = [];
  for (const [name, f] of evaluated.failures)
    details.push({
      path: `/queries/${name}/sql`,
      code: "query_failed",
      ...(f.code === "sql_timeout"
        ? { sql_reason: "timeout" }
        : f.reason !== undefined
          ? { sql_reason: f.reason }
          : {}),
      ...(f.line !== undefined ? { line: f.line } : {}),
    });
  const first = evaluated.skipped[0];
  if (first !== undefined)
    details.push({ path: `/queries/${first}`, code: "trial_budget_exceeded" });
  if (o.sources.length > 1 && !details.length) {
    const used = new Set(
      Object.values(evaluated.bindings)
        .flat()
        .map(([id]) => id),
    );
    if (o.sources.some((id) => !used.has(id))) {
      await keep(0);
      throw invalid("additional_slots");
    }
  }
  if (details.length === 0) details.push(...checkBindings(o.spec, evaluated.results));
  if (details.length > 0) {
    await keep(0);
    throw failed(details);
  }
  return {
    evaluated,
    seq,
    warnings: [...specWarnings(o.spec), ...trialWarnings(o.spec, evaluated.results)],
    keep,
  };
}

/**
 * The baselines of the new revision's insights (03-evaluation §5; 04-lifecycle §1): one whose
 * block or any query of its `based_on` changed since `before` gets a hash of the trial run's
 * results (at the defaults) and the log position the trial began at; one that did not keeps the
 * earlier baseline, copied. `written_at` moves only when the block itself changed.
 */
function baselinesOf(
  c: ArtifactCall,
  spec: ArtifactSpec,
  t: Trial,
  before: { spec: ArtifactSpec; baselines: unknown } | undefined,
): Record<string, StoredBaseline> | null {
  const keys = c.cursors.derive(BASELINE_PURPOSE);
  const old = before === undefined ? {} : parseBaselines(before.baselines);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const out: Record<string, StoredBaseline> = {};
  for (const b of spec.blocks) {
    if (b.type !== "insight") continue;
    const basedOn = (b as { based_on: string[] }).based_on;
    const was = before?.spec.blocks.find((x) => x.id === b.id);
    const blockChanged = was === undefined || !same(was, b);
    const queriesChanged = basedOn.some((q) => !same(before?.spec.queries[q], spec.queries[q]));
    const prior = old[b.id];
    const written_at = blockChanged || prior === undefined ? c.ctx.now : prior.written_at;
    if (blockChanged || queriesChanged || prior?.hash === undefined)
      out[b.id] = {
        written_at,
        hash: keyedHash(keys, resultsValue(basedOn, t.evaluated.results)),
        seq: t.seq,
      };
    else
      out[b.id] = {
        written_at,
        hash: prior.hash,
        ...(prior.seq !== undefined ? { seq: prior.seq } : {}),
      };
  }
  return Object.keys(out).length > 0 ? out : null;
}

const warningsOut = (w: readonly SpecWarning[]) =>
  w.length > 0 ? { warnings: w.map((x) => ({ ...x })) } : {};

async function recheckSources(
  tx: Parameters<typeof liveSlot>[0],
  states: readonly { slot: string; sv: number }[],
  kind: "slot" | "artifact",
) {
  const live = await liveSources(
    tx,
    states.map((s) => s.slot),
  );
  if (!live.length) throw notFound(kind);
  if (live.some((s, i) => s.sv !== states[i]?.sv))
    throw failed([{ code: "query_failed", path: "/queries", sql_reason: "unknown_name" }]);
}

// --- artifact.create ---------------------------------------------------------------------------

export async function artifactCreate(c: ArtifactCall, x: WriteExtras = {}): Promise<unknown> {
  const s = settingOf(c.tenant);
  // Its form first: a request without a slot is none a request key could name.
  const want = slotGiven(c.params["slot"]);
  const extra = c.params["additional_slots"];
  if (
    extra !== undefined &&
    (!Array.isArray(extra) ||
      !extra.length ||
      extra.length > 7 ||
      extra.some((v) => typeof v !== "string" || !v))
  )
    throw invalid("additional_slots");
  const names: string[] = extra ? [...extra].sort() : [];
  const content = {
    op: "create",
    ...(names.length ? { additional_slots: names } : {}),
    slot: want,
    spec: specText(c, x),
    note: c.params["note"] ?? null,
  };
  const k = requestKeyOf(c.ctx, c.params, content);
  return onceKeyed(async () => {
    const prior = await c.tenant.store.read((tx) =>
      withAppStorage(tx, s.role, (a) => recordOf(a, c.ctx, k)),
    );
    if (prior !== undefined) return replayed(c, s, prior);
    const visible = await c.tenant.store.read((tx) => visibleSlots(tx, c.ctx.visibility));
    const states = [want, ...names].map((name) => {
      const state = slotNamed(visible, name);
      if (!state || !inRange(c.ctx, state.slot)) throw notFound("slot");
      return state;
    });
    const sources = states.map((v) => v.slot);
    if (new Set(sources).size !== sources.length) throw invalid("additional_slots");
    const slot = states[0];
    if (!slot) throw notFound("slot");
    const text = content.spec;
    const spec = checked(text);
    const note = noteOf(c.params["note"]);
    const count = await c.tenant.store.read((tx) =>
      withAppStorage(tx, s.role, async (a) =>
        Number(
          (await a.query<{ n: string }>(`SELECT count(*) AS n FROM ${S}.artifacts`)).rows[0]?.n ??
            0,
        ),
      ),
    );
    if (count >= ARTIFACTS_MAX)
      throw new ContractError("invalid_argument", "the tenant has as many Artifacts as it may", {
        reason: "too_many_artifacts",
      });
    // The ID before the trial run: its reads carry it (01-spec-format §6 step 3).
    const id = `ar_${randomCrockford(16)}`;
    // Before the trial run: what fails after it keeps its reads (with 0) in the `catch` below.
    const restores = await restoresOf(c);
    const t = await trial(c, s, { artifact: id, rev: 1, slot, sources, spec });
    try {
      await c.tenant.store.write(async (tx) => {
        if (await keyRecorded(tx, s, c, k)) throw new KeyTaken("the request key is recorded");
        // The slot again, in the transaction that saves: frozen or removed since the trial run, it
        // is not there, and nothing is saved on it (04-lifecycle §2, §3).
        await recheckSources(tx, states, "slot");
        return withAppStorage(tx, s.role, async (a) => {
          const n = Number(
            (await a.query<{ n: string }>(`SELECT count(*) AS n FROM ${S}.artifacts`)).rows[0]?.n ??
              0,
          );
          if (n >= ARTIFACTS_MAX)
            throw new ContractError(
              "invalid_argument",
              "the tenant has as many Artifacts as it may",
              {
                reason: "too_many_artifacts",
              },
            );
          await a.query(`INSERT INTO ${S}.artifacts VALUES ($1, $2, 1, $3, $4, $3, $4, 'ok')`, [
            id,
            slot.slot,
            c.ctx.actor,
            c.ctx.now,
          ]);
          for (const source of sources.slice(1))
            await a.query(`INSERT INTO ${S}.artifact_extra_slots VALUES ($1,$2)`, [id, source]);
          const baselines = baselinesOf(c, spec, t, undefined);
          await a.query(
            `INSERT INTO ${S}.artifact_revisions VALUES ($1, 1, $2, $3::jsonb, $4, $5, $6,$7::jsonb)`,
            [
              id,
              text,
              baselines === null ? null : JSON.stringify(baselines),
              c.ctx.actor,
              c.ctx.now,
              note,
              sources.length > 1 ? JSON.stringify(t.evaluated.bindings) : null,
            ],
          );
          await record(a, c.ctx, k, { artifact: id, rev: 1, revToken: revToken(1, restores) });
        });
      });
    } catch (e) {
      await t.keep(0);
      throw e;
    }
    await t.keep(1);
    const now = await c.tenant.store.read((tx) =>
      withAppStorage(tx, s.role, (a) => readArtifact(a, id)),
    );
    return {
      artifact: await summaryOf(c, s, now as StoredArtifact, restores),
      rev: 1,
      ...warningsOut(t.warnings),
    };
  });
}

// --- artifact.update / restore -------------------------------------------------------------------

/** A new revision of `found` with `text`: validated, tried, written under the row's lock. */
async function revise(
  c: ArtifactCall,
  s: ArtifactSetting,
  found: Seen,
  base: string,
  text: string,
  note: string | null,
  k: RequestKey,
  restoreBindings?: Bindings | null,
): Promise<unknown> {
  if (found.slot === undefined) throw notFound("artifact");
  const restores = await restoresOf(c);
  if (revToken(found.artifact.rev, restores) !== base) throw outdated(found.artifact, restores);
  const spec = checked(text);
  const before = { spec: checked(found.artifact.spec), baselines: found.artifact.baselines };
  const rev = found.artifact.rev + 1;
  const expected = restoreBindings === undefined ? found.artifact.bindings : restoreBindings;
  const changedQueries = new Set<string>();
  if (restoreBindings === undefined && found.artifact.sources.length > 1) {
    for (const [name, query] of Object.entries(spec.queries)) {
      if (before.spec.queries[name]?.sql !== query.sql) changedQueries.add(name);
    }
  }
  const t = await trial(c, s, {
    artifact: found.artifact.id,
    rev,
    slot: found.slot,
    sources: found.artifact.sources,
    expected: expected ?? {},
    changedQueries,
    spec,
  });
  try {
    await c.tenant.store.write(async (tx) => {
      if (await keyRecorded(tx, s, c, k)) throw new KeyTaken("the request key is recorded");
      // The slot again, in the transaction that saves: frozen or removed since the trial run, the
      // Artifact is not there to change, and no revision is added (04-lifecycle §2, §3).
      await recheckSources(tx, found.states, "artifact");
      return withAppStorage(tx, s.role, async (a) => {
        const locked = await a.query<{ rev: number | string }>(
          `SELECT rev FROM ${S}.artifacts WHERE id = $1 FOR UPDATE`,
          [found.artifact.id],
        );
        const now = locked.rows[0];
        if (now === undefined) throw notFound("artifact");
        if (revToken(Number(now.rev), restores) !== base) {
          const current = await readArtifact(a, found.artifact.id);
          throw outdated(current as StoredArtifact, restores);
        }
        const baselines = baselinesOf(c, spec, t, before);
        await a.query(
          `INSERT INTO ${S}.artifact_revisions VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7,$8::jsonb)`,
          [
            found.artifact.id,
            rev,
            text,
            baselines === null ? null : JSON.stringify(baselines),
            c.ctx.actor,
            c.ctx.now,
            note,
            found.artifact.sources.length > 1 ? JSON.stringify(t.evaluated.bindings) : null,
          ],
        );
        await a.query(
          `UPDATE ${S}.artifacts SET rev = $2, updated_by = $3, updated_at = $4, health = 'ok' WHERE id = $1`,
          [found.artifact.id, rev, c.ctx.actor, c.ctx.now],
        );
        // The latest 100 kept (04-lifecycle §1).
        await a.query(`DELETE FROM ${S}.artifact_revisions WHERE artifact_id = $1 AND rev <= $2`, [
          found.artifact.id,
          rev - REVISIONS_KEPT,
        ]);
        await record(a, c.ctx, k, {
          artifact: found.artifact.id,
          rev,
          revToken: revToken(rev, restores),
        });
      });
    });
  } catch (e) {
    await t.keep(0);
    throw e;
  }
  await t.keep(rev);
  const now = await c.tenant.store.read((tx) =>
    withAppStorage(tx, s.role, (a) => readArtifact(a, found.artifact.id)),
  );
  return {
    artifact: await summaryOf(c, s, now as StoredArtifact, restores),
    rev,
    ...warningsOut(t.warnings),
  };
}

/**
 * A web session's `update` or `restore` whose result differs from `base_rev`'s revision in the
 * query part is refused, `invalid_argument` (`queries_need_agent`, 04-contract §18): checked before
 * the idempotency record is looked up, so that a key a user session used, sent with the same
 * content, never replays what a web session cannot do (13-web-viewer/02-sessions §3). `result`
 * gives the Spec the request makes of the base revision's, undefined when it makes none (a patch
 * that does not apply): those, and a `base_rev` of no revision, go on to the usual answers.
 */
async function displayPartOnly(
  c: ArtifactCall,
  s: ArtifactSetting,
  base: string,
  result: (baseSpec: string) => Promise<string | undefined> | string | undefined,
): Promise<void> {
  if (c.web !== true) return;
  // Not found (deleted since, say): nothing to compare; the usual path answers, a replay included.
  const found = await seen(c, s, c.params["artifact"]).catch((e: unknown) => {
    if (e instanceof ContractError && e.code === "not_found") return undefined;
    throw e;
  });
  if (found === undefined) return;
  const rev = Number(base.split(".")[0]);
  const at =
    rev === found.artifact.rev
      ? found.artifact.spec
      : (
          await c.tenant.store.read((tx) =>
            withAppStorage(tx, s.role, (a) => readRevision(a, found.artifact.id, rev)),
          )
        )?.spec;
  if (at === undefined) return;
  const text = await result(at);
  if (text === undefined) return;
  let next: unknown;
  try {
    next = JSON.parse(text);
  } catch {
    return;
  }
  if (next === null || typeof next !== "object") return;
  if (queryPartChanged(JSON.parse(at) as object, next as object)) {
    throw new ContractError("invalid_argument", "a web session changes the display part only", {
      reason: "queries_need_agent",
    });
  }
}

export async function artifactUpdate(c: ArtifactCall, x: WriteExtras = {}): Promise<unknown> {
  const s = settingOf(c.tenant);
  const hasSpec = c.params["spec"] !== undefined || x.specText !== undefined;
  const hasPatch = c.params["patch"] !== undefined;
  // Neither: the Spec is what an update gives, `missing`; both: one too many.
  if (!hasSpec && !hasPatch) throw missing("spec");
  if (hasSpec && hasPatch)
    throw new ContractError("invalid_argument", "give exactly one of spec and patch", {
      reason: "mutually_exclusive",
      param: "patch",
    });
  const base = baseRevOf(c.params["base_rev"]);
  const content = {
    op: "update",
    artifact: c.params["artifact"],
    base_rev: base,
    ...(hasSpec ? { spec: specText(c, x) } : { patch: c.params["patch"] }),
    note: c.params["note"] ?? null,
  };
  const k = requestKeyOf(c.ctx, c.params, content);
  await displayPartOnly(c, s, base, (at) => {
    if (hasSpec) return (content as { spec: string }).spec;
    const r = applyPatch(JSON.parse(at), c.params["patch"]);
    return r.ok ? JSON.stringify(r.value) : undefined;
  });
  return onceKeyed(async () => {
    const prior = await c.tenant.store.read((tx) =>
      withAppStorage(tx, s.role, (a) => recordOf(a, c.ctx, k)),
    );
    if (prior !== undefined) return replayed(c, s, prior);
    const found = await seen(c, s, c.params["artifact"]);
    let text: string;
    if (hasSpec) text = (content as { spec: string }).spec;
    else {
      const r = applyPatch(JSON.parse(found.artifact.spec), c.params["patch"]);
      if (!r.ok) throw failed(r.details);
      // A patch's result is serialized once (01-spec-format §1).
      text = JSON.stringify(r.value);
    }
    return revise(c, s, found, base, text, noteOf(c.params["note"]), k);
  });
}

export async function artifactRestore(c: ArtifactCall): Promise<unknown> {
  const s = settingOf(c.tenant);
  const base = baseRevOf(c.params["base_rev"]);
  const to = c.params["to_rev"];
  if (to === undefined) throw missing("to_rev");
  if (typeof to !== "number" || !Number.isSafeInteger(to) || to < 1) throw invalid("to_rev");
  const content = { op: "restore", artifact: c.params["artifact"], base_rev: base, to_rev: to };
  const k = requestKeyOf(c.ctx, c.params, content);
  await displayPartOnly(c, s, base, async () => {
    const found = await seen(c, s, c.params["artifact"]).catch(() => undefined);
    if (found === undefined) return undefined;
    const old = await c.tenant.store.read((tx) =>
      withAppStorage(tx, s.role, (a) => readRevision(a, found.artifact.id, to)),
    );
    return old?.spec;
  });
  return onceKeyed(async () => {
    const prior = await c.tenant.store.read((tx) =>
      withAppStorage(tx, s.role, (a) => recordOf(a, c.ctx, k)),
    );
    if (prior !== undefined) return replayed(c, s, prior);
    const found = await seen(c, s, c.params["artifact"]);
    const old =
      to > found.artifact.rev
        ? undefined
        : await c.tenant.store.read((tx) =>
            withAppStorage(tx, s.role, (a) => readRevision(a, found.artifact.id, to)),
          );
    if (old === undefined) throw notFound("revision");
    // The old revision's Spec, saved as a new revision: validated and tried against the schema now.
    return revise(c, s, found, base, old.spec, null, k, old.bindings);
  });
}

// --- artifact.delete ---------------------------------------------------------------------------

/**
 * Deletes the Artifact and its revisions (its idempotency records stay), by the order of the deletion
 * register (04-lifecycle §2 «The Artifact deletion register»), in the transaction: ① the row's lock,
 * `base_rev` checked under it; ② the register's `intent`, on disk before anything is deleted;
 * ③ the rows deleted and this deletion's own record written; then, committed, ④ `deleted`, then the
 * answer. A second deletion of the same Artifact waits for the lock, finds the row gone (or
 * changed) and writes no entry, so it never touches the first one's. When the transaction does not
 * commit after ②, the entry is taken back (only while it is still this one); a failure to take it
 * back is left to the reconciliation at the next opening, which deletes more, never less.
 */
export async function artifactDelete(c: ArtifactCall): Promise<unknown> {
  const s = settingOf(c.tenant);
  const register = s.register;
  if (register === undefined)
    throw new ContractError("unavailable", "the Artifact deletion register is not served here", {
      reason: "starting",
    });
  const base = baseRevOf(c.params["base_rev"]);
  const content = { op: "delete", artifact: c.params["artifact"], base_rev: base };
  const k = requestKeyOf(c.ctx, c.params, content);
  return onceKeyed(async () => {
    const prior = await c.tenant.store.read((tx) =>
      withAppStorage(tx, s.role, (a) => recordOf(a, c.ctx, k)),
    );
    if (prior !== undefined) return replayed(c, s, prior);
    const found = await seen(c, s, c.params["artifact"]);
    const restores = await restoresOf(c);
    if (revToken(found.artifact.rev, restores) !== base) throw outdated(found.artifact, restores);
    const summary = await summaryOf(c, s, found.artifact, restores);
    // `attempt`: this attempt's own, so a withdrawal or a correction never takes another attempt's
    // entry for its own, even one written in the same millisecond.
    const entry = {
      artifact: found.artifact.id,
      at: c.ctx.now,
      attempt: randomCrockford(16),
      state: "intent" as const,
    };
    let intent = false;
    let revisions = 0;
    try {
      revisions = await c.tenant.store.write(async (tx) => {
        if (await keyRecorded(tx, s, c, k)) throw new KeyTaken("the request key is recorded");
        // A connection: its slot again, in the transaction that deletes; frozen or removed since it
        // was read, the Artifact is one the connection no longer sees (04-contract §18
        // «Visibility»). The user session may delete it all the same.
        if (c.principal === "connection" && !(await liveSources(tx, found.artifact.sources)).length)
          throw notFound("artifact");
        return withAppStorage(tx, s.role, async (a) => {
          // ① The row's lock, base_rev checked under it.
          const locked = await a.query<{ rev: number | string }>(
            `SELECT rev FROM ${S}.artifacts WHERE id = $1 FOR UPDATE`,
            [found.artifact.id],
          );
          const now = locked.rows[0];
          if (now === undefined) throw notFound("artifact");
          if (revToken(Number(now.rev), restores) !== base) {
            const current = await readArtifact(a, found.artifact.id);
            throw outdated(current as StoredArtifact, restores);
          }
          // ② The intent, on disk before anything is deleted, while the lock is held: a deletion
          // in progress holds the lock, which the reconciliation of another process's opening
          // takes before it judges an `intent`.
          await register.put(c.tenant.tenant, entry);
          intent = true;
          // ③ The Artifact and its revisions (by cascade); this deletion's own record. Its other records
          // stay until their window ends: a retry of its creation is replayed, not done again.
          const n = Number(
            (
              await a.query<{ n: string }>(
                `SELECT count(*) AS n FROM ${S}.artifact_revisions WHERE artifact_id = $1`,
                [found.artifact.id],
              )
            ).rows[0]?.n ?? 0,
          );
          await a.query(`DELETE FROM ${S}.artifacts WHERE id = $1`, [found.artifact.id]);
          await record(a, c.ctx, k, {
            artifact: found.artifact.id,
            rev: found.artifact.rev,
            revToken: revToken(found.artifact.rev, restores),
            revisionsDeleted: n,
          });
          return n;
        });
      });
    } catch (e) {
      // Rolled back: the intent this attempt wrote taken back first (only while it is still this
      // one), then the error. A commit whose outcome is not known (its COMMIT sent, no answer)
      // keeps it, as a crash would: the next opening's reconciliation finds the row present or
      // gone and corrects it, deleting more, never less.
      if (intent && lostConnectionOf(e) !== "commit_unknown")
        await register.correct(c.tenant.tenant, entry, undefined).catch(() => undefined);
      throw e;
    }
    // ④ Deleted, then the answer. The entry may have been corrected already (another process's
    // reconciliation found the row gone): whatever it is now, the register says `deleted`.
    if (!(await register.correct(c.tenant.tenant, entry, "deleted")))
      await register.put(c.tenant.tenant, { ...entry, state: "deleted" });
    return { artifact: summary, revisions };
  });
}
