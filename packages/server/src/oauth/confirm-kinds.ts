// The extension points of a kind of the confirmation page for the user in person
// (docs/spec/05-surfaces.md «Confirmation page for the user in person», "What a kind defines"):
// what the page shows of the object, what a choice executes and what happens when the object's
// version no longer matches, how the result is shown after the `POST`, and whether it needs a fresh
// login. The page (confirm-page.ts) is the same for every kind.

import type {
  ConfirmationEntry,
  ConfirmationKind,
  CurrentUser,
  Operation,
} from "@fluxvita/saveslot-service";
import type { ConfirmTexts } from "./confirm-texts.ts";

/** What a kind is given for one page. */
export interface KindCall {
  readonly entry: ConfirmationEntry;
  readonly user: CurrentUser;
  readonly t: ConfirmTexts;
  readonly now: string;
  /** Runs an operation with the signed-in user's session; rejects with its ContractError. */
  readonly run: (operation: Operation, body: Readonly<Record<string, unknown>>) => Promise<unknown>;
  /** A principal's name in the tenant (a connection instance's), as the log records it. */
  readonly nameOf: (principal: string) => Promise<string | undefined>;
}

/** One choice a page offers: its value in the form, and its words. */
export interface KindChoice {
  readonly value: string;
  readonly label: string;
}

/** What a kind shows of its object. */
export type KindView =
  /** Open: HTML of the object (every part escaped), and the choices besides Decline. */
  | { readonly open: true; readonly html: string; readonly choices: readonly KindChoice[] }
  /** Closed or gone: HTML that says how; nothing is offered. */
  | { readonly open: false; readonly html: string };

/** What executing a choice came to. */
export type KindOutcome =
  /** Done: the result, which the page shows once (`result`). */
  | { readonly done: true; readonly result: unknown }
  /** The object's version no longer matches; `version` is its version now. */
  | { readonly mismatch: true; readonly version: string }
  /** Closed or gone meanwhile: HTML that says how. */
  | { readonly closed: true; readonly html: string }
  /** Refused, with the contract's code: nothing was done. */
  | { readonly refused: string };

/** The extension points of one kind (05-surfaces «Confirmation page for the user in person»). */
export interface ConfirmationKindHandler {
  readonly kind: ConfirmationKind;
  /**
   * Whether it needs a fresh login: a login later than the object's creation, one login one object.
   * Off unless set; no kind of this version sets it.
   */
  readonly needsFreshLogin?: boolean;
  /** What the page shows of the object, as read with the user's session now. */
  show(c: KindCall): Promise<KindView>;
  /** Executes `choice` against the version the token is bound to. */
  execute(c: KindCall, choice: string): Promise<KindOutcome>;
  /** How the result is shown on the page after the `POST`, once: HTML, every part escaped. */
  result(c: KindCall, choice: string, result: unknown): string;
  /**
   * After a mismatch, whether the object goes on with a new token at `version` (else the page says
   * it is over and issues none).
   */
  readonly renewOnMismatch: boolean;
}
