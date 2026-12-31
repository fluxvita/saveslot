// What anyone with the link of a public Artifact is given (12-artifacts/07-public-links «3. The gate
// every visit passes first», «4. Refreshing and the cache», «5. What visitors see»): a gate that
// reads the control database alone, and one result a link, kept in this process's memory. A visit
// runs no query; at most one refresh of a link is in progress.

import type { PublicEvaluateResult, SharedEvaluateResult } from "@fluxvita/saveslot-contract";
import { reconcileDeletionRegistry } from "@fluxvita/saveslot-kernel";
import { linkTokenHash } from "../artifact-links.ts";
import type { ArtifactRegister } from "../artifact-register.ts";
import { reconcileArtifactRegister } from "../artifact-settle.ts";
import { ContractError } from "../contract-error.ts";
import type { TenantId, UserId } from "../control-plane.ts";
import type { CursorKeys } from "../cursor.ts";
import { accountActive } from "../invitations.ts";
import { TenantRateLimiter } from "../rate-limit.ts";
import type { ControlDb } from "../server-control-plane.ts";
import { errorKind } from "../tenant-deletion.ts";
import type { OpenTenant, TenantPool } from "../tenant-pool.ts";
import { ownerCall } from "./share-access.ts";
import { sharedEvaluate } from "./share-evaluate.ts";
import { BUSY_RETRY_AFTER, noShare } from "./share-owner.ts";
import { PUBLIC_VIEWER } from "./share-storage.ts";
import { tenantUnread } from "./shared.ts";

/** The limits and times of the chapter; tests shorten none of them, they move the clock. */
export const PUBLIC_LIMITS = {
  /** How long what the gate read is used, from the start of its reading. */
  gateMs: 1_000,
  /** How long a result is used before it is refreshed, and until when while that is done. */
  freshMs: 5 * 60_000,
  staleMs: 15 * 60_000,
  /** How long "it cannot be seen now" is used, and a result computed while a deletion is confirmed. */
  pausedMs: 30_000,
  intentMs: 1_000,
  /** How long a request waits in all; and a refresh, for a place. */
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
/** Of this many links it is known since when each shows what it does. */
const SHOWN_MAX = 4096;

type Evaluation = Extract<SharedEvaluateResult, { view: unknown }>;
type Result = Exclude<PublicEvaluateResult, { not_modified: true }>;

/** What the gate read of a link that is public. */
interface Gate {
  readonly link: string;
  readonly tenant: TenantId;
  readonly share: string;
  /** The publication, restore and deletion counts: a result is of these three. */
  readonly counts: string;
  readonly restores: number;
  /** The tenant is being restored or imported into. */
  readonly held: boolean;
  /** A deletion, of data or of an Artifact, is being confirmed: what is read now may still have it. */
  readonly intent: boolean;
}

/** What the gate read: undefined, no public link of this token. */
interface Passed {
  readonly gate: Gate | undefined;
  /** When its reading began, by the monotonic clock. */
  readonly at: number;
}

interface Cached {
  readonly counts: string;
  /** When its evaluation began, by the monotonic clock. */
  readonly from: number;
  /** Until when it is used, and until when it is while it is being refreshed. */
  readonly fresh: number;
  readonly stale: number;
  /** Its `etag`; none when it cannot be seen now. */
  readonly etag?: string;
  /** The answer as it is sent; none: the share is not there, though the link names it. */
  readonly body: Uint8Array | undefined;
}

/** What a visitor is given: the JSON of a `PublicEvaluateResult`, or that nothing changed. */
export type PublicAnswer = Uint8Array | Extract<PublicEvaluateResult, { not_modified: true }>;

export interface PublicViewDeps {
  readonly db: Pick<ControlDb, "read">;
  readonly pool: Pick<TenantPool, "use">;
  /** The Artifact deletion register: an entry left `intent` is settled before an evaluation. */
  readonly register: ArtifactRegister;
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
  /** What the gate read last, by the token's hash; `at` once it is there. */
  readonly #gates = new Map<string, { at?: number; readonly read: Promise<Passed> }>();
  /** By link, the one looked at longest ago first. */
  readonly #cache = new Map<string, Cached>();
  #bytes = 0;
  /** By link: what it shows, and since when; kept when the result is not. */
  readonly #shown = new Map<string, { readonly etag: string; readonly at: string }>();
  /** The refresh in progress of each link, by its token's hash: one, whatever changes meanwhile. */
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
  }): Promise<PublicAnswer> {
    const hash = linkTokenHash(o.token);
    if (hash === undefined) throw noShare();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => {
      timer = setTimeout(() => no(unread()), PUBLIC_LIMITS.waitMs);
      timer.unref();
    });
    let given: Cached;
    try {
      given = await Promise.race([this.#current(hash), late]);
    } finally {
      clearTimeout(timer);
    }
    const { body, etag } = given;
    if (body === undefined) throw noShare();
    return etag !== undefined && o.ifNoneMatch === etag ? { not_modified: true, etag } : body;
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
  async #current(hash: string): Promise<Cached> {
    let counted = false;
    let made: Cached | undefined;
    for (let tries = 0; tries <= TRIES; tries++) {
      const gate = await this.#passed(hash);
      if (gate === undefined) throw noShare();
      if (!counted) this.#limited(gate.link);
      counted = true;
      if (gate.held) throw unread();
      // The refresh waited for may have begun before what the gate has read since.
      if (made?.counts === gate.counts) return made;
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
      made = await this.#refresh(hash, gate);
    }
    throw unread();
  }

  #refresh(hash: string, gate: Gate): Promise<Cached> {
    const running = this.#refreshing.get(hash);
    if (running !== undefined) return running;
    const made = this.#inTurn(() => this.#evaluated(hash))
      .catch((e: unknown) => {
        if (e instanceof ContractError && e.code === "not_found") throw e;
        this.#d.warn("public_refresh_failed", {
          tenant: gate.tenant,
          error: e instanceof ContractError ? e.code : errorKind(e),
        });
        throw unread();
      })
      .finally(() => this.#refreshing.delete(hash));
    this.#refreshing.set(hash, made);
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
      let gate = await this.#passed(hash, true);
      if (gate === undefined) throw noShare();
      if (gate.held) throw unread();
      if (gate.intent) {
        await this.#settled(gate);
        gate = await this.#passed(hash, true);
        if (gate === undefined) throw noShare();
        if (gate.held) throw unread();
      }
      const { tenant, share, counts, link } = gate;
      const from = this.#d.monotonic();
      const result = await this.#d.pool.use(tenant, (t) => this.#given(t, share));
      const after = await this.#passed(hash, true);
      if (after === undefined) throw noShare();
      if (after.counts !== counts || after.held) continue;
      const forMs =
        gate.intent || after.intent
          ? PUBLIC_LIMITS.intentMs
          : result !== undefined && "view" in result
            ? PUBLIC_LIMITS.freshMs
            : PUBLIC_LIMITS.pausedMs;
      const shown = this.#sameAs(link, result);
      const kept: Cached = {
        counts,
        from,
        fresh: from + forMs,
        stale: from + (forMs === PUBLIC_LIMITS.freshMs ? PUBLIC_LIMITS.staleMs : forMs),
        ...(shown !== undefined && "view" in shown ? { etag: shown.etag } : {}),
        // Written once, not for every visit: that would hold up everything else in the process.
        // In a buffer of its own, not a part of a shared one that would be kept with it.
        body: shown === undefined ? undefined : new TextEncoder().encode(JSON.stringify(shown)),
      };
      this.#keep(link, kept);
      return kept;
    }
    throw unread();
  }

  /**
   * Both registers brought in line with what was committed, as opening the tenant does: an `intent`
   * whose process stopped would stay one. One that cannot be is left, and tried again.
   */
  async #settled({ tenant, restores }: Gate): Promise<void> {
    const { pool, register, role } = this.#d;
    const tried = (e: unknown) => {
      if (tenantUnread(e)) throw e;
      this.#d.warn("public_refresh_failed", { tenant, error: errorKind(e) });
    };
    await pool.use(tenant, async (t) => {
      await reconcileDeletionRegistry({ store: t.store, anchor: t.anchor, tenant }).catch(tried);
      const of = { store: t.store, register, tenant, restoreCount: restores, role };
      await reconcileArtifactRegister(of).catch(tried);
    });
  }

  /** The time shown does not move while the content is the same (§4 «The time shown»). */
  #sameAs(link: string, r: Result | undefined): Result | undefined {
    if (r === undefined || !("view" in r)) return r;
    const had = this.#shown.get(link);
    const at = had?.etag === r.etag ? had.at : r.at;
    this.#shown.delete(link);
    this.#shown.set(link, { etag: r.etag, at });
    for (const oldest of this.#shown.keys()) {
      if (this.#shown.size <= SHOWN_MAX) break;
      this.#shown.delete(oldest);
    }
    return { ...r, at };
  }

  /** Undefined: the share is not there. */
  async #given(t: OpenTenant, share: string): Promise<Result | undefined> {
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
      if (e instanceof ContractError && e.code === "not_found") return undefined;
      throw e;
    }
    if (!("view" in r)) return { available: false };
    const { share: _share, from: _from, params: _params, view, ...rest } = r as Evaluation;
    const { params: _declared, ...shown } = view;
    return { ...rest, view: shown };
  }

  #drop(link: string): void {
    this.#bytes -= this.#cache.get(link)?.body?.byteLength ?? 0;
    this.#cache.delete(link);
  }

  #keep(link: string, c: Cached): void {
    const had = this.#cache.get(link);
    // A slower refresh, started before this one was, does not replace it.
    if (had !== undefined && had.from > c.from) return;
    this.#drop(link);
    this.#cache.set(link, c);
    this.#bytes += c.body?.byteLength ?? 0;
    for (const oldest of this.#cache.keys()) {
      if (this.#bytes <= PUBLIC_LIMITS.cacheBytes) break;
      this.#drop(oldest);
    }
  }

  /**
   * What the gate read no more than a second ago, else what it reads now; `afresh`, now in any
   * case. A reading that took longer than that is not used: the link may have been stopped since.
   */
  async #passed(hash: string, afresh = false): Promise<Gate | undefined> {
    const inTime = (at: number) => this.#d.monotonic() - at < PUBLIC_LIMITS.gateMs;
    for (let tries = 0; tries < 2; tries++) {
      const had = afresh || tries > 0 ? undefined : this.#gates.get(hash);
      const usable = had !== undefined && (had.at === undefined || inTime(had.at));
      const { gate, at } = await (usable ? had.read : this.#asked(hash));
      if (inTime(at)) return gate;
    }
    this.#d.warn("public_gate_unread", { error: "timeout" });
    throw unread();
  }

  /** Reads the gate, and keeps what it reads for those who come within the second. */
  #asked(hash: string): Promise<Passed> {
    if (this.#gates.size >= GATES_MAX)
      for (const [h, g] of this.#gates)
        if (g.at !== undefined && this.#d.monotonic() - g.at >= PUBLIC_LIMITS.gateMs)
          this.#gates.delete(h);
    const entry: { at?: number; readonly read: Promise<Passed> } = {
      read: this.#read(hash).then(
        (r) => {
          entry.at = r.at;
          return r;
        },
        (e: unknown) => {
          // Not kept: the next request asks again.
          if (this.#gates.get(hash) === entry) this.#gates.delete(hash);
          throw e;
        },
      ),
    };
    this.#gates.set(hash, entry);
    return entry.read;
  }

  /** The gate read afresh. */
  async #read(hash: string): Promise<Passed> {
    try {
      return await this.#d.db.read(async (tx) => {
        // From here on: waiting for a turn on the connection does not make it older.
        const at = this.#d.monotonic();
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
        if (x === undefined || Number(x.named) !== Number(x.restores))
          return { at, gate: undefined };
        if (!(await accountActive(tx, x.owner, ""))) return { at, gate: undefined };
        const gate = {
          link: x.link,
          tenant: x.tenant,
          share: x.share,
          counts: [x.generation, x.restores, x.deletions].map(Number).join(" "),
          restores: Number(x.restores),
          held: x.held === true,
          intent: x.intent,
        };
        return { at, gate };
      });
    } catch (e) {
      this.#d.warn("public_gate_unread", { error: errorKind(e) });
      throw unread();
    }
  }
}
