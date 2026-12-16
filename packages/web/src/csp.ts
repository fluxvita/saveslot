// What the built pages must not contain under their Content-Security-Policy
// (docs/spec/13-web-viewer/01-origins.md §3): `script-src 'self'` and `style-src 'self'`, with no
// 'unsafe-inline' and no eval. An inline script, an inline `<style>`, a `style` attribute, an
// event handler attribute or a `javascript:` address would be refused by the browser, or, were the
// policy ever loosened, would be a place for injected code. Checked on dist/ by ./dist.test.ts.

/** The problems in one HTML file, each as `<file>: <what>`; none when it is clean. */
export function inlineProblems(file: string, html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1] ?? "";
    if (!/\bsrc\s*=/i.test(attrs)) out.push(`${file}: an inline <script>`);
    else if (/\bsrc\s*=\s*["']?\s*data:/i.test(attrs))
      out.push(`${file}: a <script> from a data: address`);
    if ((m[2] ?? "").trim() !== "") out.push(`${file}: a <script> with content`);
  }
  if (/<style\b/i.test(html)) out.push(`${file}: an inline <style>`);
  for (const m of html.matchAll(/<[a-z][^>]*>/gi)) {
    const tag = m[0];
    if (/\sstyle\s*=/i.test(tag)) out.push(`${file}: a style attribute in ${tag}`);
    if (/\son[a-z]+\s*=/i.test(tag)) out.push(`${file}: an event handler attribute in ${tag}`);
    if (/=\s*["']?\s*javascript:/i.test(tag)) out.push(`${file}: a javascript: address in ${tag}`);
  }
  return out;
}
