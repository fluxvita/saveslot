// One evaluation a browser for the pages showing the same Artifact with the same parameters
// (docs/spec/13-web-viewer/02-sessions.md §3.1, 02-sessions «One evaluation for the pages showing
// the same»). The service counts checks per (caller, Artifact, parameters), so such pages checking
// each on its own would refuse one another. The page whose evaluation is due takes a lock named
// after the two (Web Locks), evaluates, and sends the result to the others over a broadcast
// channel; each takes it as its own evaluation. Both are named after the signed-in user too. Where the browser has no Web Locks or no
// BroadcastChannel, each page evaluates on its own.

import type { ArtifactEvaluation, ParamValue } from "@fluxvita/saveslot-contract";
import type { ChannelLike, LocksLike } from "./activity-hub.ts";

export const EVALUATION_CHANNEL = "saveslot-web-evaluations";

/**
 * How long a page keeps the lock once it has sent its result: the lock and the channel are not
 * ordered, and a page whose turn came with the lock free and the result still on its way would
 * evaluate again. Far less than the 30 seconds until the next evaluation can be due.
 */
export const HOLD_MS = 10_000;

/** What one page tells the others: an evaluation made, or a check refused until a moment. */
export type SharedEvaluation = {
  readonly artifact: string;
  /** The parameters it was made with (`paramsKey`). */
  readonly params: string;
} & (
  | {
      /** When its request was sent: entries that arrived before are in it. */
      readonly startedAt: number;
      readonly evaluation: ArtifactEvaluation;
    }
  | { readonly limitedUntil: number }
);

/**
 * The parameters of an evaluation as one text: each one the Spec declares, chosen or at its
 * default, so that a default given and one left out are alike, as the service counts them.
 */
export function paramsKey(
  spec: Record<string, unknown>,
  chosen: Record<string, ParamValue> | undefined,
): string {
  const declared = spec["params"];
  if (typeof declared !== "object" || declared === null) return "[]";
  return JSON.stringify(
    Object.entries(declared as Record<string, { kind?: unknown; default?: unknown } | null>)
      .map(([name, decl]) => {
        const v = chosen !== undefined && Object.hasOwn(chosen, name) ? chosen[name] : undefined;
        if (v === undefined) return [name, decl?.default ?? null];
        if (typeof v === "string") return [name, v];
        return "preset" in v ? [name, v.preset] : [name, v.from, v.to];
      })
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
  );
}

export interface EvaluationShareOptions {
  /** The signed-in user's ID: pages of one user share, and only they. */
  readonly identity: string;
  readonly locks?: LocksLike | undefined;
  readonly channel?: ((name: string) => ChannelLike) | undefined;
}

export class EvaluationShare {
  readonly #locks: LocksLike | undefined;
  readonly #channel: ChannelLike | undefined;
  readonly #name: string;
  /** The locks whose evaluation has been sent to the others since they were taken. */
  readonly #sent = new Set<string>();

  constructor(o: EvaluationShareOptions, heard: (m: SharedEvaluation) => void) {
    this.#name = `${EVALUATION_CHANNEL}:${o.identity}`;
    // Sharing needs both: a lock to pick one page, and a channel to reach the others.
    const shared = o.locks !== undefined && o.channel !== undefined;
    this.#locks = shared ? o.locks : undefined;
    this.#channel = shared ? o.channel?.(this.#name) : undefined;
    if (this.#channel !== undefined)
      this.#channel.onmessage = (e) => heard(e.data as SharedEvaluation);
  }

  publish(m: SharedEvaluation): void {
    if ("evaluation" in m) this.#sent.add(this.#lockOf(m.artifact, m.params));
    this.#channel?.postMessage(m);
  }

  #lockOf(artifact: string, params: string): string {
    return `${this.#name}:${artifact}:${params}`;
  }

  /**
   * Runs `evaluate` unless another page is evaluating the same Artifact with the same parameters:
   * then undefined, and its result comes over the channel. The lock is kept for `HOLD_MS` more
   * when `evaluate` sent a result (`publish`), and freed at once when it did not.
   */
  exclusive<T>(
    artifact: string,
    params: string,
    evaluate: () => Promise<T>,
  ): Promise<T | undefined> {
    const locks = this.#locks;
    if (locks === undefined) return evaluate();
    const name = this.#lockOf(artifact, params);
    return new Promise((resolve, reject) => {
      let asked = false;
      const run = async (lock: unknown) => {
        asked = true;
        if (lock === null || lock === undefined) return resolve(undefined);
        this.#sent.delete(name);
        await evaluate().then(resolve, reject);
        if (this.#sent.has(name)) await new Promise((r) => setTimeout(r, HOLD_MS));
      };
      locks
        .request(name, { ifAvailable: true }, run)
        // The browser refuses locks here: on its own.
        .catch((e) => (asked ? reject(e) : void evaluate().then(resolve, reject)));
    });
  }

  close(): void {
    if (this.#channel === undefined) return;
    this.#channel.onmessage = null;
    this.#channel.close();
  }
}
