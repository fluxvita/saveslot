// What every page of the confirmation page for the user in person is made with (docs/spec/
// 05-surfaces.md «Confirmation page for the user in person»): its headers, its frame, and what its
// one-time form is bound to.

import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  type ConfirmationEntry,
  escapeHtml,
  PAGE_HEADERS,
  PAGE_ICON,
  PAGE_MARK,
} from "@fluxvita/saveslot-service";
import type { ConfirmTexts } from "./confirm-texts.ts";
import { STYLE } from "./consent.ts";
import { HANDHELD_IMAGE } from "./handheld.ts";

/** The Decline button's value: it executes nothing. */
export const DECLINE = "decline";

/**
 * The authorization page's look, and what only this page has: lists of terms, and SQL shown whole.
 * One text that never changes, since the page's policy allows it by its hash. The page shows what
 * agents wrote, so no other style is allowed, a `style` attribute neither: nothing is to be styled
 * but by these rules.
 */
export const CONFIRM_STYLE = `${STYLE}
.card{width:min(100%,560px);overflow-wrap:anywhere}
h2,h3{margin:0;font-size:15px;font-weight:600;line-height:1.4}
h2{font-size:17px}
dl{display:grid;gap:4px;margin:0}
dt{font-size:13px;color:#5b5d65}
dt:not(:first-child){margin-top:8px}
dd{margin:0;font-weight:500}
ul{margin:0;padding-left:20px;font-weight:400}
code,pre{font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
pre{margin:0;padding:10px 14px;border-radius:10px;background:#f6f4f0;white-space:pre-wrap}
dd>code:only-child{font-size:18px;font-weight:600;letter-spacing:.06em}
.compare,.once{display:grid;gap:8px;min-width:0}
.compare h3{font-size:13px;color:#5b5d65}
.once{padding:14px 16px;border-radius:10px;background:#f6f4f0}
.once dd>code{font-size:14px;font-weight:400;letter-spacing:0;user-select:all}
[role=alert],[role=status]{padding:12px 16px;border-radius:10px;background:#f6f4f0;font-weight:600}
.choices{display:grid;gap:10px}`;

const STYLE_SOURCE = `'sha256-${createHash("sha256").update(CONFIRM_STYLE).digest("base64")}'`;

/** The page's headers: the login page's, its one style allowed, with the opener policy; never cached. */
export function send(res: ServerResponse, status: number, html: string): number {
  res.writeHead(status, {
    ...Object.fromEntries(
      PAGE_HEADERS.map(([k, v]) => [
        k,
        k === "content-security-policy" ? `${v}; style-src ${STYLE_SOURCE}` : v,
      ]),
    ),
    "content-type": "text/html; charset=utf-8",
    "cross-origin-opener-policy": "same-origin",
    "content-length": Buffer.byteLength(html),
  });
  res.end(html);
  return status;
}

/** A page; `heading` in place of the title every kind shares, which stays the browser tab's. */
export function page(t: ConfirmTexts, body: string, heading: string = t.title): string {
  return `<!doctype html>
<html lang="${t.htmlLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${PAGE_ICON}<title>${escapeHtml(t.title)}</title>
<style>${CONFIRM_STYLE}</style>
</head><body><header>${PAGE_MARK}SaveSlot</header>
<main><div class="card"><img class="handheld" src="${HANDHELD_IMAGE}" alt=""><h1>${escapeHtml(heading)}</h1>
${body}
</div></main></body></html>
`;
}

export const say = (
  t: ConfirmTexts,
  res: ServerResponse,
  status: number,
  message: string,
  heading?: string,
) => send(res, status, page(t, `<p role="alert">${escapeHtml(message)}</p>`, heading));

/**
 * What a page's one-time form token is bound to: the sign-in, this token's record, and the choices
 * the page offered (`offered`, the values in its order), so that the form's list cannot be changed.
 */
export const formBinding = (session: string, e: ConfirmationEntry, offered: string) =>
  `${session} confirm ${e.hash} ${offered}`;
