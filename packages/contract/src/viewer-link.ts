// The shapes of a receipt's link to the viewer (docs/zh-CN/spec/13-web-viewer/01-origins.md §2):
// one rule for the server's check of `SAVESLOT_VIEWER_URL` at start and for the check MCP and the
// CLI make before they write the line, so that a base the server took always gives a line.

const CROCKFORD = "[0-9A-HJKMNP-TV-Z]";
/** Scheme, host, an optional port, an optional path of plain segments; no query, fragment, escape. */
const BASE = "https?://[A-Za-z0-9.:[\\]-]{1,255}(?:/[A-Za-z0-9._~-]{1,255}){0,16}";
/** A page's address of 13-web-viewer/05-browsing §8 made of IDs only: a slot, a table, a record. */
const PAGE = `/slots/sl_${CROCKFORD}{16}(?:/tables/t[1-9][0-9]{0,8}(?:/rows/[re]_${CROCKFORD}{26})?)?`;

/** A base `SAVESLOT_VIEWER_URL` may give (06-cli §4.1). */
export const VIEWER_BASE: RegExp = new RegExp(`^${BASE}$`);
/** A receipt's `path` (local mode): a page's address alone. */
export const VIEWER_PATH: RegExp = new RegExp(`^${PAGE}$`);
/** A receipt's `link`: a base, then a page's address. */
export const VIEWER_LINK: RegExp = new RegExp(`^${BASE}${PAGE}$`);
