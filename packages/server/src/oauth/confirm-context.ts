// What the confirmation page for the user in person is given (docs/spec/05-surfaces.md
// «Confirmation page for the user in person»), shared by its framework and the kinds with a page of
// their own.

import type {
  Asker,
  Confirmations,
  ControlPendingOperations,
  CursorKeys,
  Principal,
  ServedTenant,
  SharingOperations,
  TenantId,
  UserId,
} from "@fluxvita/saveslot-service";
import type { ConfirmationKindHandler } from "./confirm-kinds.ts";
import type { ConsentContext } from "./consent.ts";

/** A user of a tenant, as a caller with a user session's rights (`serverUserCaller`). */
export type UserCallerOf = (
  tenant: TenantId,
  user: UserId,
) => { use<T>(fn: (t: ServedTenant, principal: Principal) => Promise<T>): Promise<T> };

export interface ConfirmPageContext extends ConsentContext {
  /** The tokens; absent, the routes are not there. */
  readonly confirmations?: Confirmations;
  /** What the kinds read and execute run with the signed-in user's session. */
  readonly userCaller?: UserCallerOf;
  readonly cursors?: CursorKeys;
  /** What web and console sessions asked for (`operation`); absent, there is no such page. */
  readonly pending?: ControlPendingOperations;
  /** Runs the operations of sharing, and says who accepted an invitation. */
  readonly sharing?: SharingOperations;
  /** Where a page of `operation` links back to, by the front end that asked; absent: no link. */
  readonly returnTo?: { readonly [from in Asker["from"]]?: string };
  readonly windows?: { readonly requestKey: number; readonly idempotencyKey: number };
  /** Tests only: the kinds, in place of this version's. */
  readonly kinds?: ReadonlyMap<string, ConfirmationKindHandler>;
}
