// One long poll of `activity` a browser, shared by the viewer's pages (docs/spec/13-web-viewer/
// 02-sessions.md §3.1, 02-sessions «One long poll a browser»): a lock the browser keeps between
// its pages (Web Locks) picks the page that polls, and a broadcast channel carries the entries it
// reads, its position and a restore to the other pages. When that page closes, or its session ends,
// its lock is released and a waiting page takes over from the last position it heard. The lock and
// the channel are named after the signed-in user: pages of another user share nothing with these.
// Where the browser has no Web Locks or no BroadcastChannel, each page polls on its own.
//
// The hub knows nothing of Artifacts: it hands entries to its listeners, and each Artifact page
// decides what concerns it (./artifact-refresh.ts).

import type {
  ActivityEntry,
  ActivityFeedResult,
  ActivityPosition,
} from "@fluxvita/saveslot-contract";
import { WebError } from "./client.ts";

/** The part of `navigator.locks` the hub uses. */
export interface LocksLike {
  request(
    name: string,
    options: { ifAvailable?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => Promise<void>,
  ): Promise<unknown>;
}

/** The part of a `BroadcastChannel` the hub uses. */
export interface ChannelLike {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  close(): void;
}

/** The part of the client the hub uses. */
export interface ActivitySource {
  getActivity(q: {
    after: ActivityPosition | "end";
    wait_ms?: number;
    signal?: AbortSignal;
  }): Promise<ActivityFeedResult>;
}

export interface HubListener {
  /** Entries read after the position this listener started from. */
  entries(entries: readonly ActivityEntry[]): void;
  /**
   * What changed is not known: a restore or an import (410 `handle_expired`, `restored`), or the
   * first position after a start that could not take one. Evaluate again.
   */
  resync(): void;
  /** This page's session expired or was voided: it has stopped polling. */
  unauthorized(login: string | undefined, reason: string | undefined): void;
}

export interface HubSubscription {
  /**
   * The position this listener starts from, taken before it evaluates (02-sessions «Position and
   * the start»); undefined when none could be taken (it is then sent `resync` once one is).
   */
  readonly start: Promise<ActivityPosition | undefined>;
  unsubscribe(): void;
}

export interface ActivityHubOptions {
  readonly source: ActivitySource;
  /** The signed-in user's ID: pages of one user share, and only they. */
  readonly identity: string;
  /** `navigator.locks`; absent: this page polls on its own. */
  readonly locks?: LocksLike | undefined;
  /** Opens the channel between pages; absent: this page polls on its own. */
  readonly channel?: ((name: string) => ChannelLike) | undefined;
  /** `wait_ms` of each long poll. */
  readonly waitMs?: number;
  /** How long a page waits for the polling page to answer with its position. */
  readonly askTimeoutMs?: number;
}

/** The lock and the channel, before the user's ID: per origin, as the browser keeps them. */
export const ACTIVITY_LOCK = "saveslot-web-activity";

const WAIT_MS = 25_000;
const ASK_TIMEOUT_MS = 3_000;
const BACKOFF_FIRST_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;
/**
 * An empty page with nothing more, answered sooner than this, is followed by a pause of this long:
 * a service that is stopping answers a long poll at once (05-surfaces section 14), and the poll
 * must not spin on it.
 */
const QUICK_EMPTY_MS = 1_000;
/** How long past its wait a poll may take before it is given up and tried again. */
const POLL_GRACE_MS = 15_000;

type Message =
  | { t: "ask" }
  | { t: "pos"; position: ActivityPosition }
  | { t: "entries"; entries: ActivityEntry[]; position: ActivityPosition }
  | { t: "restored"; position: ActivityPosition };

interface Subscriber {
  readonly listener: HubListener;
  /** The position it started from; entries at or before it are in its evaluation. */
  start: ActivityPosition | undefined;
  /** Its start took no position: the next position heard sends it `resync`. */
  needsResync: boolean;
}

/** One run of the hub: from its first listener to its last, or to a 401. */
interface Run {
  readonly abort: AbortController;
  readonly channel: ChannelLike | undefined;
  stopped: boolean;
  role: "pending" | "leader" | "follower";
  /** The leader's position (the next poll's `after`), or a follower's last heard. */
  position: ActivityPosition | undefined;
  /** Waiting for a position: the role decided, or an answer to `ask`. */
  readonly waiters: Array<(p: ActivityPosition | undefined) => void>;
  readonly roleKnown: Promise<void>;
  setRoleKnown: () => void;
  /** Wakes a pause of the leader's loop when the run stops. */
  wake: (() => void) | undefined;
}

const isPosition = (v: unknown): v is ActivityPosition =>
  typeof v === "object" &&
  v !== null &&
  Number.isSafeInteger((v as ActivityPosition).seq) &&
  Number.isSafeInteger((v as ActivityPosition).restore_count);

const after = (entry: ActivityEntry, start: ActivityPosition | undefined): boolean =>
  start === undefined || entry.seq > start.seq;

export class ActivityHub {
  readonly #source: ActivitySource;
  readonly #locks: LocksLike | undefined;
  readonly #openChannel: ((name: string) => ChannelLike) | undefined;
  readonly #name: string;
  readonly #waitMs: number;
  readonly #askTimeoutMs: number;
  readonly #subscribers = new Set<Subscriber>();
  #run: Run | undefined;

  constructor(o: ActivityHubOptions) {
    this.#source = o.source;
    this.#name = `${ACTIVITY_LOCK}:${o.identity}`;
    // Sharing needs both: a lock to pick one page, and a channel to reach the others.
    const shared = o.locks !== undefined && o.channel !== undefined;
    this.#locks = shared ? o.locks : undefined;
    this.#openChannel = shared ? o.channel : undefined;
    this.#waitMs = o.waitMs ?? WAIT_MS;
    this.#askTimeoutMs = o.askTimeoutMs ?? ASK_TIMEOUT_MS;
  }

  /** This page's part, for tests and the browser test's page. */
  get role(): "idle" | "pending" | "leader" | "follower" {
    return this.#run === undefined || this.#run.stopped ? "idle" : this.#run.role;
  }

  subscribe(listener: HubListener): HubSubscription {
    const sub: Subscriber = { listener, start: undefined, needsResync: false };
    this.#subscribers.add(sub);
    const run = this.#run !== undefined && !this.#run.stopped ? this.#run : this.#begin();
    const start = this.#startOf(run).then((p) => {
      if (!this.#subscribers.has(sub)) return p;
      sub.start = p;
      sub.needsResync = p === undefined;
      return p;
    });
    return {
      start,
      unsubscribe: () => {
        if (!this.#subscribers.delete(sub)) return;
        if (this.#subscribers.size === 0 && this.#run === run) this.#stop(run);
      },
    };
  }

  #begin(): Run {
    let setRoleKnown = () => {};
    const roleKnown = new Promise<void>((r) => {
      setRoleKnown = r;
    });
    const run: Run = {
      abort: new AbortController(),
      channel: this.#openChannel?.(this.#name),
      stopped: false,
      role: "pending",
      position: undefined,
      waiters: [],
      roleKnown,
      setRoleKnown,
      wake: undefined,
    };
    this.#run = run;
    if (run.channel !== undefined) run.channel.onmessage = (e) => this.#onMessage(run, e.data);
    const locks = this.#locks;
    if (locks === undefined) {
      void this.#lead(run);
      return run;
    }
    // Taken at once when no page holds it; otherwise this page follows, and waits for it.
    locks
      .request(this.#name, { ifAvailable: true }, async (lock) => {
        if (lock !== null && lock !== undefined) return this.#lead(run);
        if (run.stopped) return;
        run.role = "follower";
        run.setRoleKnown();
        locks
          .request(this.#name, { signal: run.abort.signal }, () => this.#lead(run))
          .catch(() => {});
      })
      .catch(() => {
        // The browser refuses locks here (storage blocked): this page polls on its own.
        if (run.role === "pending") void this.#lead(run);
      });
    return run;
  }

  #stop(run: Run): void {
    if (run.stopped) return;
    run.stopped = true;
    run.abort.abort();
    run.wake?.();
    if (run.channel !== undefined) {
      run.channel.onmessage = null;
      run.channel.close();
    }
    for (const w of run.waiters.splice(0)) w(undefined);
    run.setRoleKnown();
    if (this.#run === run) this.#run = undefined;
  }

  /** The position a new listener starts from (02-sessions «Position and the start»). */
  async #startOf(run: Run): Promise<ActivityPosition | undefined> {
    await run.roleKnown;
    if (run.stopped) return undefined;
    if (run.role === "leader") {
      if (run.position !== undefined) return run.position;
      return new Promise((r) => run.waiters.push(r));
    }
    // A follower asks the polling page; with no answer in time it takes the end itself, a read
    // that does not wait and holds no waiter.
    const answered = new Promise<ActivityPosition | undefined>((r) => run.waiters.push(r));
    run.channel?.postMessage({ t: "ask" } satisfies Message);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<"timeout">((r) => {
      timer = setTimeout(() => r("timeout"), this.#askTimeoutMs);
    });
    const first = await Promise.race([answered, timedOut]);
    clearTimeout(timer);
    if (first !== "timeout") return first;
    if (run.stopped) return undefined;
    try {
      const r = await this.#source.getActivity({
        after: "end",
        wait_ms: 0,
        signal: run.abort.signal,
      });
      // Kept as where to go on from, should this page take over before it hears the poll.
      run.position ??= r.next_position;
      return r.next_position;
    } catch (e) {
      if (e instanceof WebError && e.status === 401) this.#unauthorized(run, e);
      return undefined;
    }
  }

  #onMessage(run: Run, data: unknown): void {
    if (run.stopped || typeof data !== "object" || data === null) return;
    const m = data as Message;
    if (m.t === "ask") {
      if (run.role === "leader" && run.position !== undefined)
        run.channel?.postMessage({ t: "pos", position: run.position } satisfies Message);
      return;
    }
    // Only the polling page sends the rest; a leader hears no other leader.
    if (run.role === "leader") return;
    if (!isPosition(m.position)) return;
    if (m.t === "pos") this.#heard(run, m.position);
    else if (m.t === "entries" && Array.isArray(m.entries)) {
      this.#heard(run, m.position);
      this.#deliver(m.entries);
    } else if (m.t === "restored") {
      this.#heard(run, m.position);
      this.#restored();
    }
  }

  /** A position known: kept, given to those waiting for one, and a start that had none resynced. */
  #heard(run: Run, position: ActivityPosition): void {
    run.position = position;
    for (const w of run.waiters.splice(0)) w(position);
    for (const sub of this.#subscribers) {
      if (!sub.needsResync) continue;
      sub.needsResync = false;
      sub.start = position;
      sub.listener.resync();
    }
  }

  #deliver(entries: readonly ActivityEntry[]): void {
    for (const sub of [...this.#subscribers]) {
      const mine = entries.filter((e) => after(e, sub.start));
      if (mine.length > 0) sub.listener.entries(mine);
    }
  }

  #restored(): void {
    for (const sub of [...this.#subscribers]) {
      sub.start = undefined;
      sub.listener.resync();
    }
  }

  /** Only this page: in local mode each page has a token of its own, and the next asks with its. */
  #unauthorized(run: Run, e: { login?: string | undefined; reason?: string | undefined }): void {
    if (run.stopped) return;
    const subs = [...this.#subscribers];
    this.#stop(run);
    for (const sub of subs) sub.listener.unauthorized(e.login, e.reason);
  }

  #post(run: Run, m: Message): void {
    run.channel?.postMessage(m);
  }

  /** A pause the run's stop cuts short. */
  #pause(run: Run, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        run.wake = undefined;
        resolve();
      }
      run.wake = done;
    });
  }

  /** One poll, given up when its answer is long overdue (a connection gone without a sign). */
  async #poll(run: Run, from: ActivityPosition | undefined): Promise<ActivityFeedResult> {
    const wait = from === undefined ? 0 : this.#waitMs;
    const overdue = new AbortController();
    const timer = setTimeout(() => overdue.abort(), wait + POLL_GRACE_MS);
    try {
      return await this.#source.getActivity({
        after: from ?? "end",
        wait_ms: wait,
        signal: AbortSignal.any([run.abort.signal, overdue.signal]),
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /** The polling page's loop, for as long as it holds the lock (02-sessions «Answers of the long poll»). */
  async #lead(run: Run): Promise<void> {
    if (run.stopped) return;
    run.role = "leader";
    run.setRoleKnown();
    let backoff = BACKOFF_FIRST_MS;
    /** The poll before was answered 410: a second in a row waits, so as not to spin. */
    let expired = false;
    /** The position was refused: the pages resync once there is another. */
    let lost = false;
    while (!run.stopped) {
      const from = run.position;
      const began = Date.now();
      try {
        const r = await this.#poll(run, from);
        if (run.stopped) return;
        if (from !== undefined) {
          backoff = BACKOFF_FIRST_MS;
          expired = false;
        }
        this.#heard(run, r.next_position);
        if (lost) {
          lost = false;
          this.#post(run, { t: "restored", position: r.next_position });
          this.#restored();
        }
        if (r.entries.length > 0) {
          this.#post(run, { t: "entries", entries: r.entries, position: r.next_position });
          this.#deliver(r.entries);
        } else {
          this.#post(run, { t: "pos", position: r.next_position });
          // More to read: at once, even after an empty page.
          if (from !== undefined && !r.has_more && Date.now() - began < QUICK_EMPTY_MS)
            await this.#pause(run, QUICK_EMPTY_MS);
        }
      } catch (e) {
        if (run.stopped) return;
        if (e instanceof WebError && e.status === 401) {
          this.#unauthorized(run, e);
          return;
        }
        const current = e instanceof WebError ? e.body?.error["current"] : undefined;
        if (e instanceof WebError && e.code === "handle_expired" && isPosition(current)) {
          this.#heard(run, current);
          this.#post(run, { t: "restored", position: current });
          this.#restored();
          if (!expired) {
            expired = true;
            backoff = BACKOFF_FIRST_MS;
            continue;
          }
          await this.#pause(run, backoff);
          backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
          continue;
        }
        if (e instanceof WebError && e.status === 400 && from !== undefined) {
          // Not a position of this log (another's, or past its end): from the end again.
          run.position = undefined;
          lost = true;
          await this.#pause(run, backoff);
          backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
          continue;
        }
        // A start with no position: those waiting go on without one, and resync once there is.
        if (from === undefined) for (const w of run.waiters.splice(0)) w(undefined);
        if (e instanceof WebError && e.status === 429) {
          await this.#pause(run, (e.retryAfter ?? 1) * 1000);
          continue;
        }
        await this.#pause(run, backoff);
        backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
      }
    }
  }
}

/** The browser's Web Locks and a way to open one of its channels, where it has them. */
export function browserSharing(): {
  locks: LocksLike | undefined;
  channel: ((name: string) => ChannelLike) | undefined;
} {
  const nav = (globalThis as { navigator?: { locks?: LocksLike } }).navigator;
  const Channel = (
    globalThis as unknown as { BroadcastChannel?: new (name: string) => ChannelLike }
  ).BroadcastChannel;
  return {
    locks: nav?.locks,
    channel: Channel !== undefined ? (name) => new Channel(name) : undefined,
  };
}

let shared: { source: ActivitySource; identity: string; hub: ActivityHub } | undefined;

/** This page's hub for a client and the user it is signed in as, with the browser's locks and channel where it has them. */
export function activityHubFor(source: ActivitySource, identity: string): ActivityHub {
  if (shared?.source === source && shared.identity === identity) return shared.hub;
  const hub = new ActivityHub({ source, identity, ...browserSharing() });
  shared = { source, identity, hub };
  return hub;
}
