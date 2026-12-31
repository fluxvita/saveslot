// The web session as `GET /web/session` and `POST /web/session` give it, and the answers that are
// only on /web (docs/spec/13-web-viewer/02-sessions.md §5). Written here from the spec: the
// contract package does not carry them, as /web is not part of the operation contract.

/** `WebSession` (02-sessions §5). */
export interface WebSession {
  /** id: the user ID (u_…); name: the account name, or the display name an external login gave. */
  user: { id: string; name: string };
  mode: "local" | "server";
  /** When it expires; in server mode it moves as the session is used (13-web-viewer/02-sessions §2.3). */
  expires_at: string;
  /** Server mode: where to sign in, as a 401 gives it. */
  login?: string;
  /** Server mode only: sent in `X-CSRF-Token` with every non-GET request. */
  csrf?: string;
  /** Optional capabilities this deployment turned on; empty for now. Unknown items are ignored. */
  features: string[];
  /** The deployer's help link, when configured. */
  help_url?: string;
  home_url?: string;
  /**
   * The confirmation page cannot carry out what this session asks for: it is confirmed on the
   * command line. Absent when it can, or when the service does not know.
   */
  confirms_in_browser?: false;
  /** The service's version, as `/ready` gives it: the layout editor edits only at its own minor version. */
  version: string;
}

/** The error codes only /web answers with (02-sessions §5), besides the contract's. */
export type WebOnlyErrorCode = "origin_mismatch" | "csrf_mismatch" | "code_invalid" | "code_used";

/** An error body on /web: `{"error": {...}}`; a 401 in server mode also gives `login`. */
export interface WebErrorBody {
  error: { code: string; message?: string; reason?: string; [k: string]: unknown };
  login?: string;
}
