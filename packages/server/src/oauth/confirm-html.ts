// What every page of the confirmation page for the user in person is made with (docs/spec/
// 05-surfaces.md «Confirmation page for the user in person»): its headers, its frame, and what its
// one-time form is bound to.

import type { ServerResponse } from "node:http";
import {
  type ConfirmationEntry,
  escapeHtml,
  PAGE_HEADERS,
  PAGE_ICON,
} from "@fluxvita/saveslot-service";
import type { ConfirmTexts } from "./confirm-texts.ts";

/** The Decline button's value: it executes nothing. */
export const DECLINE = "decline";

/** The page's headers: the login page's, with the opener policy; never cached. */
export function send(res: ServerResponse, status: number, html: string): number {
  res.writeHead(status, {
    ...Object.fromEntries(PAGE_HEADERS),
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
<html lang="${t.htmlLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${PAGE_ICON}<title>${escapeHtml(t.title)}</title></head>
<body><main><h1>${escapeHtml(heading)}</h1>
${body}
</main></body></html>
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
