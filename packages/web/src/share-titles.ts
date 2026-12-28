// What a query is called where its owner reads what sharing gives (docs/spec/13-web-viewer/
// 05-browsing.md «Sharing one's own Artifact»).

/**
 * The titles of the blocks that use `query`, as its own, in their text or as what they are based on:
 * what a person knows it by on the page. One without a title is not in it.
 */
export function titlesOf(query: string, blocks: readonly unknown[]): string[] {
  const shown = blocks.filter(
    (b): b is Record<string, unknown> =>
      typeof b === "object" &&
      b !== null &&
      (b as Record<string, unknown>)["hidden"] !== true &&
      typeof (b as Record<string, unknown>)["title"] === "string" &&
      (b as Record<string, unknown>)["title"] !== "",
  );
  const named = shown.filter(
    ({ query: own, based_on, body }) =>
      own === query ||
      (Array.isArray(based_on) && based_on.includes(query)) ||
      (typeof body === "string" && body.includes(`{{${query}.`)),
  );
  return [...new Set(named.map((b) => b["title"] as string))];
}
