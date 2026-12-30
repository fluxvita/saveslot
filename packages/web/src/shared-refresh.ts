// When the page of an Artifact someone else shares evaluates, and what it then shows
// (docs/spec/13-web-viewer/05-browsing.md «Shared with me»). The person who looks does not get the
// owner's `activity`, so it checks with its `etag` every five minutes, in the foreground only. What
// can no longer be seen is taken away at once; what could not be updated stays, and is said to be old.

import type {
  ParamValue,
  PublicEvaluateResult,
  SharedEvaluateResult,
} from "@fluxvita/saveslot-contract";
import { WebError } from "./web-error.ts";

export const CHECK_EVERY_MS = 5 * 60_000;
/** Back in the foreground: checked at once when the last check is at least this old. */
export const CHECK_AGAIN_MS = 30_000;

type Answer = SharedEvaluateResult | PublicEvaluateResult;
export type SharedParams = Readonly<Record<string, ParamValue>>;

export interface SharedState {
  /** `none`: nothing was given yet. `gone`: no such share, and none will come back. */
  readonly kind: "none" | "shown" | "unavailable" | "gone";
  /** With `shown` only. */
  readonly evaluation?: Extract<Answer, { queries: unknown }>;
  /** The parameters chosen last, also before their answer is there; none, the Artifact's defaults. */
  readonly params?: SharedParams;
  readonly checking: boolean;
  /** The last check failed: what is shown, when anything is, is from before it. */
  readonly failed?: unknown;
  /** With `failed` and `shown`: what is shown is for other parameters than those chosen last. */
  readonly earlierChoice?: true;
  /** The last check found what is shown unchanged, at this moment. */
  readonly unchangedAt?: Date;
}

export interface SharedRefreshDeps {
  readonly evaluate: (o: {
    readonly params?: SharedParams;
    readonly etag?: string;
    readonly signal: AbortSignal;
  }) => Promise<Answer>;
  readonly hidden: () => boolean;
  /** Told of a 401, after what is shown was taken away, with the parameters chosen last. */
  readonly onUnauthorized: (params: SharedParams | undefined) => void;
  /** Told what is left of the parameters chosen, once some are not taken any more. */
  readonly onDropped?: (params: SharedParams | undefined) => void;
  /** Chosen before the page was loaded. */
  readonly params?: SharedParams;
  readonly now?: () => number;
}

export class SharedRefresh {
  readonly #d: SharedRefreshDeps;
  readonly #heard = new Set<() => void>();
  #state: SharedState = { kind: "none", checking: false };
  #timer: ReturnType<typeof setTimeout> | undefined;
  #request: AbortController | undefined;
  #running: Promise<void> | undefined;
  /** One more with each `dispose`: a run begun before it does nothing more. */
  #epoch = 0;
  /** The parameters what is shown was evaluated with. */
  #madeWith: SharedParams | undefined;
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
    if (this.#d.params !== undefined && this.#state.params === undefined)
      this.#set({ ...this.#state, params: this.#d.params });
    return this.check();
  }

  /**
   * Evaluates now, with the parameters chosen last: the person's own refresh. One at a time, since
   * the share takes only one and giving a request up does not end it at the service: while one is on
   * its way, that one.
   */
  check(): Promise<void> {
    if (this.#disposed || this.#state.kind === "gone") return Promise.resolve();
    this.#running ??= this.#run(this.#epoch);
    return this.#running;
  }

  /**
   * Evaluates with other parameters; what is shown stays until the answer is there. While one is on
   * its way, as soon as that one is answered, with those chosen last.
   */
  choose(params: SharedParams): Promise<void> {
    if (!this.#disposed && this.#state.kind !== "gone") this.#set({ ...this.#state, params });
    return this.check();
  }

  /** The page went to the background, or came back. */
  seen() {
    if (this.#disposed || this.#running !== undefined) return;
    if (this.#d.hidden()) {
      clearTimeout(this.#timer);
      return;
    }
    // Limited by the last check: that one gave nothing, so again once the wait is over.
    const limited = this.#notBefore > this.#checkedAt;
    const due = limited || this.#now() - this.#checkedAt >= CHECK_AGAIN_MS;
    this.#wait(due ? 0 : CHECK_EVERY_MS);
  }

  /** Ends it: nothing is kept of what was shared once the page is left. */
  dispose() {
    this.#disposed = true;
    clearTimeout(this.#timer);
    this.#epoch += 1;
    this.#request?.abort();
    this.#request = undefined;
    this.#running = undefined;
    this.#set({ kind: "none", checking: false });
  }

  #wait(ms: number) {
    clearTimeout(this.#timer);
    if (this.#disposed || this.#state.kind === "gone" || this.#d.hidden()) return;
    const wait = Math.max(ms, this.#notBefore - this.#now());
    this.#timer = setTimeout(() => void this.check(), wait);
  }

  async #run(epoch: number): Promise<void> {
    clearTimeout(this.#timer);
    for (;;) {
      const { params, evaluation } = this.#state;
      this.#set({ ...this.#state, checking: true });
      // The `etag` is of what is shown: not sent for parameters it was not made with.
      const etag = params === this.#madeWith ? evaluation?.etag : undefined;
      let answer: Answer | undefined;
      let failed: unknown;
      this.#request = new AbortController();
      try {
        answer = await this.#d.evaluate({
          ...(params !== undefined ? { params } : {}),
          ...(etag !== undefined ? { etag } : {}),
          signal: this.#request.signal,
        });
      } catch (e) {
        failed = e;
      }
      if (epoch !== this.#epoch) return;
      const now = without(this.#state);
      const refused = failed instanceof WebError ? failed : undefined;
      if (refused?.status === 401) {
        const { params: last } = this.#state;
        this.dispose();
        this.#d.onUnauthorized(last);
        return;
      }
      if (refused?.code === "not_found") return this.#end({ kind: "gone", checking: false });
      const { params: chosen, ...rest } = now;
      const kept = chosen !== undefined ? { params: chosen } : {};
      if (answer !== undefined && "available" in answer)
        return this.#end({ kind: "unavailable", ...kept, checking: false });
      if (refused?.code === "rate_limited") {
        // What was chosen is kept, and sent once the wait is over.
        if (refused.retryAfter !== undefined)
          this.#notBefore = this.#now() + refused.retryAfter * 1000;
        return this.#end(this.#notUpdated(now, failed));
      }
      // Others were chosen meanwhile: what this one gave is no longer what is asked for.
      if (chosen !== params) continue;
      // The Artifact takes other parameters than it did: with its default for the one refused.
      if (refused?.code === "invalid_argument" && params !== undefined) {
        const left = withoutRefused(params, refused.body?.error["param"]);
        this.#set({ ...rest, ...(left !== undefined ? { params: left } : {}) });
        this.#d.onDropped?.(left);
        continue;
      }
      if (answer === undefined) return this.#end(this.#notUpdated(now, failed));
      if ("not_modified" in answer)
        return this.#end({ ...now, unchangedAt: new Date(this.#now()), checking: false });
      this.#madeWith = params;
      return this.#end({ kind: "shown", evaluation: answer, ...kept, checking: false });
    }
  }

  #notUpdated(now: SharedState, failed: unknown): SharedState {
    const earlier = now.kind === "shown" && !sameParams(now.params, this.#madeWith);
    return { ...now, failed, ...(earlier ? { earlierChoice: true } : {}), checking: false };
  }

  #end(s: SharedState) {
    this.#running = undefined;
    this.#request = undefined;
    this.#checkedAt = this.#now();
    this.#set(s);
    const limited = this.#notBefore - this.#checkedAt;
    this.#wait(limited > 0 ? limited : CHECK_EVERY_MS);
  }
}

/** `s` without what the last check said of itself. */
function without({
  failed: _f,
  unchangedAt: _u,
  earlierChoice: _e,
  ...s
}: SharedState): SharedState {
  return s;
}

/** `params` but the one an error names (`p.<name>`, `params/<name>`); none left, or none named: all. */
function withoutRefused(params: SharedParams, named: unknown): SharedParams | undefined {
  const name = typeof named === "string" ? named.replace(/^(p\.|params\/)/, "") : "";
  if (!Object.hasOwn(params, name)) return undefined;
  const { [name]: _, ...left } = params;
  return Object.keys(left).length > 0 ? left : undefined;
}

/** By their values: a choice changed and changed back is the same one. */
function sameParams(a: SharedParams = {}, b: SharedParams = {}): boolean {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(
    (k) => JSON.stringify(a[k]) === JSON.stringify(b[k]),
  );
}
