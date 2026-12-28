// When the page of an Artifact someone else shares evaluates, and what it then shows
// (docs/spec/13-web-viewer/05-browsing.md «Shared with me»). The person who looks does not get the
// owner's `activity`, so it checks with its `etag` every five minutes, in the foreground only. What
// can no longer be seen is taken away at once; what could not be updated stays, and is said to be old.

import type {
  ParamValue,
  SharedEvaluateResult,
  SharedEvaluation,
} from "@fluxvita/saveslot-contract";
import { WebError } from "./client.ts";

export const CHECK_EVERY_MS = 5 * 60_000;
/** Back in the foreground: checked at once when the last check is at least this old. */
export const CHECK_AGAIN_MS = 30_000;

export type SharedParams = Readonly<Record<string, ParamValue>>;

export interface SharedState {
  /** `none`: nothing was given yet. `gone`: no such share, and none will come back. */
  readonly kind: "none" | "shown" | "unavailable" | "gone";
  /** With `shown` only. */
  readonly evaluation?: SharedEvaluation;
  /** The parameters chosen; none, the Artifact's defaults. */
  readonly params?: SharedParams;
  readonly checking: boolean;
  /** The last check failed: what is shown, when anything is, is from before it. */
  readonly failed?: unknown;
  /** The last check found what is shown unchanged, at this moment. */
  readonly unchangedAt?: Date;
}

export interface SharedRefreshDeps {
  readonly evaluate: (o: {
    readonly params?: SharedParams;
    readonly etag?: string;
    readonly signal: AbortSignal;
  }) => Promise<SharedEvaluateResult>;
  readonly hidden: () => boolean;
  /** Told of a 401, after what is shown was taken away. */
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  readonly now?: () => number;
}

export class SharedRefresh {
  readonly #d: SharedRefreshDeps;
  readonly #heard = new Set<() => void>();
  #state: SharedState = { kind: "none", checking: false };
  #timer: ReturnType<typeof setTimeout> | undefined;
  #request: AbortController | undefined;
  #checkedAt = 0;
  /** Not before this moment: the service asked to wait. */
  #notBefore = 0;
  #disposed = false;

  constructor(deps: SharedRefreshDeps) {
    this.#d = deps;
  }

  /** The same object until something changes. */
  readonly state = (): SharedState => this.#state;
  readonly subscribe = (fn: () => void): (() => void) => {
    this.#heard.add(fn);
    return () => this.#heard.delete(fn);
  };

  #now(): number {
    return this.#d.now?.() ?? Date.now();
  }

  #set(s: SharedState) {
    this.#state = s;
    for (const fn of [...this.#heard]) fn();
  }

  /** Begins, also after `dispose`: the page may be put up again. */
  open(): Promise<void> {
    this.#disposed = false;
    return this.check();
  }

  /** Evaluates now: the person's own refresh. */
  check(): Promise<void> {
    return this.#evaluate(this.#state.params);
  }

  /** Evaluates with other parameters; what is shown stays until the answer is there. */
  choose(params: SharedParams): Promise<void> {
    return this.#evaluate(params);
  }

  /** The page went to the background, or came back. */
  seen() {
    if (this.#disposed || this.#request !== undefined) return;
    if (this.#d.hidden()) {
      clearTimeout(this.#timer);
      return;
    }
    this.#wait(this.#now() - this.#checkedAt >= CHECK_AGAIN_MS ? 0 : CHECK_EVERY_MS);
  }

  /** Ends it: nothing is kept of what was shared once the page is left. */
  dispose() {
    this.#disposed = true;
    clearTimeout(this.#timer);
    this.#request?.abort();
    this.#request = undefined;
    this.#set({ kind: "none", checking: false });
  }

  #wait(ms: number) {
    clearTimeout(this.#timer);
    if (this.#disposed || this.#state.kind === "gone" || this.#d.hidden()) return;
    const wait = Math.max(ms, this.#notBefore - this.#now());
    this.#timer = setTimeout(() => void this.check(), wait);
  }

  async #evaluate(params: SharedParams | undefined, again = false): Promise<void> {
    if (this.#disposed || this.#state.kind === "gone") return;
    clearTimeout(this.#timer);
    // One at a time: the share takes only one, and only the last asked for is shown.
    this.#request?.abort();
    const request = new AbortController();
    this.#request = request;
    const before = this.#state;
    // The `etag` is of what is shown: not sent for parameters it was not made with.
    const etag = params === before.params ? before.evaluation?.etag : undefined;
    const chosen = params !== undefined ? { params } : {};
    this.#set({ ...before, checking: true });
    let next: SharedState;
    try {
      const r = await this.#d.evaluate({
        ...chosen,
        ...(etag !== undefined ? { etag } : {}),
        signal: request.signal,
      });
      if (this.#request !== request) return;
      if ("not_modified" in r)
        next = { ...without(before), unchangedAt: new Date(this.#now()), checking: false };
      else if ("available" in r) next = { kind: "unavailable", ...chosen, checking: false };
      else next = { kind: "shown", evaluation: r, ...chosen, checking: false };
    } catch (e) {
      if (this.#request !== request) return;
      if (e instanceof WebError && e.status === 401) {
        this.dispose();
        this.#d.onUnauthorized(e.login, e.reason);
        return;
      }
      // The Artifact takes other parameters than it did: with its defaults, once.
      if (e instanceof WebError && e.code === "invalid_argument" && params !== undefined && !again)
        return this.#evaluate(undefined, true);
      if (e instanceof WebError && e.code === "not_found") next = { kind: "gone", checking: false };
      else {
        if (e instanceof WebError && e.code === "rate_limited" && e.retryAfter !== undefined)
          this.#notBefore = this.#now() + e.retryAfter * 1000;
        next = { ...without(before), failed: e, checking: false };
      }
    }
    this.#request = undefined;
    this.#checkedAt = this.#now();
    this.#set(next);
    const limited = this.#notBefore - this.#checkedAt;
    this.#wait(limited > 0 ? limited : CHECK_EVERY_MS);
  }
}

/** `s` without what the last check said of itself. */
function without({ failed: _f, unchangedAt: _u, ...s }: SharedState): SharedState {
  return s;
}
