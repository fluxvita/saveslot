// Invitations (docs/spec/04-contract-types.md «8.1 `connections.*`»; 02-architecture §9): what
// listing, sending and confirming one have in common, whatever it gives.

import type { Instant, UntrustedText } from "./common.ts";

/** `"in_"` and 16 characters. */
export type InvitationId = string;

export interface InvitationBase {
  id: InvitationId;
  /** `stalled`: the confirmation stopped half way. Listing leaves out `used` and `withdrawn`. */
  status: "waiting" | "accepted" | "stalled" | "expired" | "used" | "withdrawn";
  created_at: Instant;
  expires_at: Instant;
  /** The name of the account that accepted, at that time: given when accepted or stalled. */
  account?: UntrustedText;
  /** The same; sent back as it is by the confirmation. None when it cannot be confirmed now. */
  acceptance?: string;
  /** The same; the code to tell the person by, 6 characters, which the page for accepting shows. */
  code?: string;
}
