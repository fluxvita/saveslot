// The way back to an `https` client after a consent answer, as the tests read it: the page that
// refreshes to the redirect URI (consent.ts `handOff`), its address taken from the refresh and checked
// against the link the page gives a browser that does not refresh.
import { expect } from "vitest";

const entities = (s: string) =>
  s
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");

/** Where the answer `r` sends the browser back to; fails the test unless it is the hand-off page. */
export async function wayBack(r: Response): Promise<URL> {
  expect(r.status).toBe(200);
  expect(r.headers.get("location")).toBeNull();
  expect(r.headers.get("cache-control")).toBe("no-store");
  const html = await r.text();
  expect(html).toContain('<meta name="referrer" content="no-referrer">');
  const to = /<meta http-equiv="refresh" content="0;url=([^"]+)">/.exec(html)?.[1];
  const link = /<a href="([^"]+)" rel="noreferrer">/.exec(html)?.[1];
  expect(to).toBeDefined();
  expect(link).toBe(to);
  return new URL(entities(to as string));
}
