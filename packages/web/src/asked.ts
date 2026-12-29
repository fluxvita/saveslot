// The operations this page asked for and a person confirms elsewhere (docs/spec/13-web-viewer/
// 05-browsing.md «Operations that need confirmation», 08-reverification.md): what the service recorded
// of each, and where it stands. Kept by the client, so in memory only: another page of the viewer in
// the same tab still has them, and one loaded again does not.

import type { ConfirmationStatus } from "@fluxvita/saveslot-contract";
import type { WebErrorBody } from "./session.ts";

export type AskedKind =
  | "connections.issue"
  | "connections.update"
  | "policy.set"
  | "export"
  | "artifact.share_invite"
  | "artifact.share_confirm";

/** `unknown`: the service has it no more, so what came of it is not known. */
export type AskedStatus = ConfirmationStatus["status"] | "unknown";

/** What the page asked for, before the service recorded it. */
export interface AskedFor {
  readonly kind: AskedKind;
  /** The page it was started from, which shows it. */
  readonly place: string;
  /** The ID of the connection, slot, Artifact, invitation or share; none for a new connection and an export. */
  readonly target?: string;
  /** The name of the connection, the slot, the Artifact, or the account it is shared with; empty for an export. */
  readonly name: string;
}

export interface Asked extends AskedFor {
  readonly id: string;
  readonly expiresAt: string;
  readonly confirmUrl?: string;
  readonly status: AskedStatus;
  /** The last read of its status failed: `status` is an earlier one. */
  readonly unread: boolean;
}

export const isSettled = (x: Asked): boolean => x.status !== "waiting" && x.status !== "executing";

/** Only an address of the web is a link: never a `javascript:` one. */
function webAddress(x: unknown): string | undefined {
  if (typeof x !== "string") return undefined;
  try {
    return /^https?:$/.test(new URL(x).protocol) ? x : undefined;
  } catch {
    return undefined;
  }
}

/** What a refusal recorded of `o`; undefined when it is another refusal. */
export function askedOf(
  e: { readonly code: string; readonly body: WebErrorBody | undefined },
  o: AskedFor,
): Asked | undefined {
  if (e.body === undefined || e.code !== "reverification_required") return undefined;
  const { pending, expires_at, confirm_url } = e.body.error;
  if (typeof pending !== "string" || typeof expires_at !== "string") return undefined;
  const url = webAddress(confirm_url);
  return {
    ...o,
    id: pending,
    expiresAt: expires_at,
    ...(url !== undefined ? { confirmUrl: url } : {}),
    status: "waiting",
    unread: false,
  };
}

export class AskedOperations {
  #list: readonly Asked[] = [];
  readonly #heard = new Set<() => void>();

  /** The same array until something changes. */
  readonly list = (): readonly Asked[] => this.#list;

  readonly subscribe = (fn: () => void): (() => void) => {
    this.#heard.add(fn);
    return () => this.#heard.delete(fn);
  };

  #set(list: readonly Asked[]) {
    this.#list = list;
    for (const fn of [...this.#heard]) fn();
  }

  /** The newest first; one recorded before (the same request sent again) is there once. */
  add(x: Asked) {
    this.#set([x, ...this.#list.filter((y) => y.id !== x.id)]);
  }

  update(id: string, o: Pick<Asked, "unread"> & Partial<Pick<Asked, "status">>) {
    const now = this.#list.find((x) => x.id === id);
    if (now === undefined || (now.unread === o.unread && (o.status ?? now.status) === now.status))
      return;
    this.#set(this.#list.map((x) => (x.id === id ? { ...x, ...o } : x)));
  }

  remove(id: string) {
    this.#set(this.#list.filter((x) => x.id !== id));
  }

  clear() {
    this.#set([]);
  }
}

/** Whether the service answered: otherwise it may have recorded the request, or done it. */
export const answered = (e: { readonly status: number; readonly code: string }): boolean =>
  !(e.code === "http_error" && (e.status >= 500 || e.status === 200));

/**
 * The `Idempotency-Key` of what is sent: the same one again only for the same content that got no
 * answer.
 */
export class AskKeys {
  #last: { readonly content: string; readonly key: string } | undefined;

  for(content: unknown): string {
    const text = JSON.stringify(content);
    if (this.#last?.content !== text) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const key = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
      this.#last = { content: text, key };
    }
    return this.#last.key;
  }

  answered() {
    this.#last = undefined;
  }
}
