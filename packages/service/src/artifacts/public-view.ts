// What anyone with the link of a public Artifact is given (12-artifacts/07-public-links «3. The gate
// every visit passes first», «4. Refreshing and the cache», «5. What visitors see»): a gate that
// reads the control database alone, and one result a link, kept in this process's memory. A visit
// runs no query; at most one refresh of a link is in progress.

import type { PublicEvaluateResult, SharedEvaluateResult } from "@fluxvita/saveslot-contract";
import { reconcileDeletionRegistry } from "@fluxvita/saveslot-kernel";
import { linkTokenHash } from "../artifact-links.ts";
import { ContractError } from "../contract-error.ts";
import type { TenantId, UserId } from "../control-plane.ts";
import type { CursorKeys } from "../cursor.ts";
import { accountActive } from "../invitations.ts";
import { TenantRateLimiter } from "../rate-limit.ts";
import type { ControlDb } from "../server-control-plane.ts";
import { errorKind } from "../tenant-deletion.ts";
import type { OpenTenant, TenantPool } from "../tenant-pool.ts";
import { ownerCall } from "./share-access.ts";
import { BUSY_RETRY_AFTER, noShare, sharedEvaluate } from "./share-evaluate.ts";
import { PUBLIC_VIEWER } from "./share-storage.ts";
import { tenantUnread } from "./shared.ts";

/** The limits and times of the chapter; tests shorten none of them, they move the clock. */
export const PUBLIC_LIMITS = {
  /** How long what the gate read is used, from before it was read. */
  gateMs: 1_000,
  /** How long a result is used before it is refreshed, and until when while that is done. */
  freshMs: 5 * 60_000,
  staleMs: 15 * 60_000,
  /** How long "it cannot be seen now" is used, and a result computed while a deletion is confirmed. */
  pausedMs: 30_000,
  intentMs: 1_000,
  /** How long a request waits, for a place to refresh in included. */
  waitMs: 10_000,
  refreshes: 4,
  perMinute: 600,
  resultBytes: 1024 * 1024,
  cacheBytes: 64 * 1024 * 1024,
} as const;

/** Tries of one refresh, when what the gate reads changed under it. */
const TRIES = 3;
/** Beyond this many tokens, those the gate read too long ago are dropped. */
const GATES_MAX = 1024;

type Evaluation = Extract<SharedEvaluateResult, { view: unknown }>;
type PublicEvaluation = Extract<PublicEvaluateResult, { view: unknown }>;

/** What the gate read of a link that is public. */
interface Gate {
  readonly link: string;
  readonly tenant: TenantId;
  readonly share: string;
  /** The publication, restore and deletion counts: a result is of these three. */
  readonly counts: string;
  /** The tenant is being restored or imported into. */
  readonly held: boolean;
  /** A deletion, of data or of an Artifact, is being confirmed: what is read now may still have it. */
  readonly intent: boolean;
}

interface Cached {
  readonly counts: string;
  /** When its evaluation began, by the monotonic clock. */
  readonly from: number;
  /** Until when it is used, and until when it is while it is being refreshed. */
  readonly fresh: number;
  readonly stale: number;
  /** Null: the share is not there, though the link names it. */
  readonly result: PublicEvaluation | { readonly available: false } | null;
  readonly bytes: number;
}

export interface PublicViewDeps {
  readonly db: Pick<ControlDb, "read">;
  readonly pool: Pick<TenantPool, "use">;
  readonly cursors: CursorKeys;
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
  readonly role: string;
  /** The service log; never the token, nor its hash. */
  readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  /** Milliseconds, never going back. */
  readonly monotonic: () => number;
}

const unread = () =>
  new ContractError("unavailable", "it cannot be read now; try again", {
    reason: "busy",
    retry_after: BUSY_RETRY_AFTER,
  });

export class PublicView {
  readonly #d: PublicViewDeps;
  readonly #perMinute: TenantRateLimiter;
  /** What the gate read, by the token's hash; undefined within: no public link of this token. */
  readonly #gates = new Map<
    string,
    { readonly at: number; readonly read: Promise<Gate | undefined> }
  >();
  /** By link, the one looked at longest ago first. */
  readonly #cache = new Map<string, Cached>();
  #bytes = 0;
  /** The refresh of each link in progress, by the link and the counts it was started for. */
  readonly #refreshing = new Map<string, Promise<Cached>>();
  #running = 0;
  readonly #waiting: (() => void)[] = [];

  constructor(deps: PublicViewDeps) {
    this.#d = deps;
    this.#perMinute = new TenantRateLimiter(
      PUBLIC_LIMITS.perMinute,
      PUBLIC_LIMITS.perMinute,
      deps.monotonic,
    );
  }

  /** `public.evaluate`. The limit of the source address is taken before this is called. */
  async evaluate(o: {
    readonly token: unknown;
    readonly ifNoneMatch?: unknown;
  }): Promise<PublicEvaluateResult> {
    const hash = linkTokenHash(o.token);
    if (hash === undefined) throw noShare();
    const gate = await this.#gate(hash);
    if (gate === undefined) throw noShare();
    this.#limited(gate.link);
    if (gate.held) throw unread();
    const { result } = await this.#current(hash, gate);
    if (result === null) throw noShare();
    if ("view" in result && o.ifNoneMatch === result.etag)
      return { not_modified: true, etag: result.etag };
    return result;
  }

  #limited(link: string): void {
    try {
      this.#perMinute.take(link);
    } catch {
      throw new ContractError("rate_limited", "too many requests; try again", {
        reason: "busy",
        retry_after: BUSY_RETRY_AFTER,
      });
    }
  }

  /** The result to give: the one kept while it can be used, else the refresh's. */
  async #current(hash: string, gate: Gate): Promise<Cached> {
    const had = this.#cache.get(gate.link);
    if (had !== undefined && had.counts === gate.counts) {
      const now = this.#d.monotonic();
      if (now < had.stale) {
        this.#cache.delete(gate.link);
        this.#cache.set(gate.link, had);
        // Its failure is logged where it is met; the old one goes on until it is too old.
        if (now >= had.fresh) void this.#refresh(hash, gate).catch(() => {});
        return had;
      }
    } else if (had !== undefined) this.#drop(gate.link);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => {
      timer = setTimeout(() => no(unread()), PUBLIC_LIMITS.waitMs);
      timer.unref();
    });
    try {
      return await Promise.race([this.#refresh(hash, gate), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** One refresh a link; one started for other counts is not this one's to wait for. */
  #refresh(hash: string, gate: Gate): Promise<Cached> {
    const key = `${gate.link} ${gate.counts}`;
    const running = this.#refreshing.get(key);
    if (running !== undefined) return running;
    const made = this.#inTurn(() => this.#evaluated(hash))
      .catch((e: unknown) => {
        if (!(e instanceof ContractError))
          this.#d.warn("public_refresh_failed", { tenant: gate.tenant, error: errorKind(e) });
        throw e instanceof ContractError && e.code === "not_found" ? e : unread();
      })
      .finally(() => this.#refreshing.delete(key));
    this.#refreshing.set(key, made);
    return made;
  }

  /** Runs `f` when fewer than the refreshes allowed are running; refused when that takes long. */
  async #inTurn<T>(f: () => Promise<T>): Promise<T> {
    if (this.#running < PUBLIC_LIMITS.refreshes) this.#running++;
    else {
      // The place is handed over by the one that leaves it: `#running` stays.
      await new Promise<void>((go, no) => {
        const turn = () => {
          clearTimeout(timer);
          go();
        };
        const timer = setTimeout(() => {
          this.#waiting.splice(this.#waiting.indexOf(turn), 1);
          no(unread());
        }, PUBLIC_LIMITS.waitMs);
        timer.unref();
        this.#waiting.push(turn);
      });
    }
    try {
      return await f();
    } finally {
      const next = this.#waiting.shift();
      if (next !== undefined) next();
      else this.#running--;
    }
  }

  /**
   * Evaluates the link as the gate has it now, and keeps the result when the gate has the same
   * after it: an evaluation may take seconds, in which its owner may stop it or delete data.
   */
  async #evaluated(hash: string): Promise<Cached> {
    for (let tries = 0; tries < TRIES; tries++) {
      let gate = await this.#read(hash);
      if (gate === undefined) throw noShare();
      if (gate.held) throw unread();
      if (gate.intent) {
        await this.#d.pool
          .use(gate.tenant, (t) =>
            reconcileDeletionRegistry({ store: t.store, anchor: t.anchor, tenant: t.tenant }),
          )
          .catch((e: unknown) => {
            if (tenantUnread(e)) throw e;
          });
        gate = await this.#read(hash);
        if (gate === undefined) throw noShare();
        if (gate.held) throw unread();
      }
      const { tenant, share, counts, link } = gate;
      const from = this.#d.monotonic();
      const result = await this.#d.pool.use(tenant, (t) => this.#given(t, share));
      const after = await this.#read(hash);
      if (after === undefined) throw noShare();
      if (after.counts !== counts || after.held) continue;
      const forMs =
        gate.intent || after.intent
          ? PUBLIC_LIMITS.intentMs
          : result !== null && "view" in result
            ? PUBLIC_LIMITS.freshMs
            : PUBLIC_LIMITS.pausedMs;
      const kept: Cached = {
        counts,
        from,
        fresh: from + forMs,
        stale: from + (forMs === PUBLIC_LIMITS.freshMs ? PUBLIC_LIMITS.staleMs : forMs),
        result: this.#sameAs(link, result),
        bytes: Buffer.byteLength(JSON.stringify(result), "utf8"),
      };
      this.#keep(link, kept);
      return kept;
    }
    throw unread();
  }

  /** The time shown does not move while the content is the same (§4 «The time shown»). */
  #sameAs(link: string, r: Cached["result"]): Cached["result"] {
    const had = this.#cache.get(link)?.result;
    return r !== null && "view" in r && had != null && "view" in had && had.etag === r.etag
      ? { ...r, at: had.at }
      : r;
  }

  async #given(t: OpenTenant, share: string): Promise<Cached["result"]> {
    let r: SharedEvaluateResult;
    try {
      r = await sharedEvaluate({
        ...ownerCall(this.#d.role, t),
        cursors: this.#d.cursors,
        share,
        viewer: PUBLIC_VIEWER,
        maxBytes: PUBLIC_LIMITS.resultBytes,
        warn: this.#d.warn,
      });
    } catch (e) {
      if (e instanceof ContractError && e.code === "not_found") return null;
      throw e;
    }
    if (!("view" in r)) return { available: false };
    const { share: _share, from: _from, params: _params, view, ...rest } = r as Evaluation;
    const { params: _declared, ...shown } = view;
    return { ...rest, view: shown };
  }

  #drop(link: string): void {
    this.#bytes -= this.#cache.get(link)?.bytes ?? 0;
    this.#cache.delete(link);
  }

  #keep(link: string, c: Cached): void {
    const had = this.#cache.get(link);
    // A slower refresh, started before this one was, does not replace it.
    if (had !== undefined && had.from > c.from) return;
    this.#drop(link);
    this.#cache.set(link, c);
    this.#bytes += c.bytes;
    for (const oldest of this.#cache.keys()) {
      if (this.#bytes <= PUBLIC_LIMITS.cacheBytes) break;
      this.#drop(oldest);
    }
  }

  /** What the gate read no more than a second ago, else what it reads now. */
  async #gate(hash: string): Promise<Gate | undefined> {
    const now = this.#d.monotonic();
    const had = this.#gates.get(hash);
    if (had !== undefined && now - had.at < PUBLIC_LIMITS.gateMs) return had.read;
    if (this.#gates.size >= GATES_MAX)
      for (const [h, g] of this.#gates)
        if (now - g.at >= PUBLIC_LIMITS.gateMs) this.#gates.delete(h);
    const read = this.#read(hash);
    this.#gates.set(hash, { at: now, read });
    try {
      return await read;
    } catch (e) {
      // Not kept: the next request asks again.
      if (this.#gates.get(hash)?.read === read) this.#gates.delete(hash);
      throw e;
    }
  }

  /** The gate read afresh. */
  async #read(hash: string): Promise<Gate | undefined> {
    try {
      return await this.#d.db.read(async (tx) => {
        const r = await tx.query<{
          link: string;
          tenant: TenantId;
          share: string;
          owner: UserId;
          named: string | number;
          generation: string | number;
          restores: string | number;
          deletions: string | number;
          held: boolean;
          intent: boolean;
        }>(
          `SELECT l.link, l.tenant, l.public_share AS share, t.owner,
                  l.public_restore_count AS named, l.generation,
                  COALESCE(a.restore_count, 0) AS restores,
                  COALESCE(a.deletion_count, 0) AS deletions,
                  (a.restore_id IS NOT NULL OR a.import_id IS NOT NULL) AS held,
                  (EXISTS (SELECT 1 FROM anchor_deletions d
                            WHERE d.tenant = l.tenant AND d.entry::jsonb->>'state' = 'intent')
                   OR EXISTS (SELECT 1 FROM anchor_artifact_deletions d
                               WHERE d.tenant = l.tenant AND d.state = 'intent')) AS intent
             FROM artifact_links l
             JOIN tenants t ON t.id = l.tenant AND t.state = 'active'
             LEFT JOIN anchors a ON a.tenant = l.tenant
            WHERE l.token_hash = $1 AND l.public_share IS NOT NULL`,
          [hash],
        );
        const x = r.rows[0];
        if (x === undefined || Number(x.named) !== Number(x.restores)) return undefined;
        if (!(await accountActive(tx, x.owner, ""))) return undefined;
        return {
          link: x.link,
          tenant: x.tenant,
          share: x.share,
          counts: [x.generation, x.restores, x.deletions].map(Number).join(" "),
          held: x.held === true,
          intent: x.intent,
        };
      });
    } catch (e) {
      this.#d.warn("public_gate_unread", { error: errorKind(e) });
      throw unread();
    }
  }
}
