// Cancellable, scope-checked request gate for route detail loaders (#639).

export interface GuardedRequest {
  readonly signal: AbortSignal;
  /** True only while this request is still the latest active request for the active scope. */
  readonly isCurrent: () => boolean;
}

/**
 * Coordinates in-flight async requests scoped to a route identity (e.g. `slotId` or
 * `slotId/tableId`). Starting a new request or changing scope aborts any previous in-flight
 * request, and `isCurrent()` stays false for superseded, aborted, or cross-scope completions
 * even when the underlying fetch ignores `AbortSignal`.
 */
export class RequestGate {
  #controller: AbortController | null = null;
  #scope = "";

  setScope(scope: string): void {
    if (this.#scope !== scope) {
      this.#scope = scope;
      this.abort();
    }
  }

  start(scope: string): GuardedRequest {
    this.abort();
    this.#scope = scope;
    const controller = new AbortController();
    this.#controller = controller;
    return {
      signal: controller.signal,
      isCurrent: () =>
        this.#controller === controller && !controller.signal.aborted && this.#scope === scope,
    };
  }

  abort(): void {
    this.#controller?.abort();
    this.#controller = null;
  }
}
