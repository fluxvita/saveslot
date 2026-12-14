// The check of the built pages against the Content-Security-Policy (./csp.ts), first on
// hand-written pages: it finds each kind of inline code, and passes a page with none.

import { describe, expect, it } from "vitest";
import { inlineProblems } from "./csp.ts";

describe("inlineProblems", () => {
  it("passes a page that only loads its scripts and styles from files", () => {
    const html = `<!doctype html><html><head>
      <script type="module" crossorigin src="/assets/index-abc.js"></script>
      <link rel="stylesheet" href="/assets/index-abc.css"></head>
      <body><div id="root"></div></body></html>`;
    expect(inlineProblems("index.html", html)).toEqual([]);
  });

  it.each([
    ["an inline script", "<script>alert(1)</script>", "an inline <script>"],
    ["an inline module script", '<script type="module">import "x"</script>', "an inline <script>"],
    [
      "a script with a src and content",
      '<script src="/a.js">x()</script>',
      "a <script> with content",
    ],
    ["a script from a data: address", '<script src="data:text/javascript,x"></script>', "data:"],
    ["an inline style element", "<style>body{}</style>", "an inline <style>"],
    ["a style attribute", '<div style="color:red"></div>', "a style attribute"],
    ["an event handler attribute", '<img src="/a.png" onerror="x()">', "an event handler"],
    ["a javascript: address", '<a href="javascript:x()">a</a>', "javascript:"],
  ])("finds %s", (_n, snippet, what) => {
    const problems = inlineProblems("p.html", `<html><body>${snippet}</body></html>`);
    expect(problems.some((p) => p.includes(what))).toBe(true);
  });
});
