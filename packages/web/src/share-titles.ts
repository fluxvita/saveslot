// What a query is called where its owner reads what sharing gives (docs/spec/13-web-viewer/
// 05-browsing.md «Sharing one's own Artifact»).

/**
 * The titles of the blocks that show `query`: what a person knows it by on the page. Those it is the
 * query of; with none that has a title, those whose text it is in or that are based on it.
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
  const own = shown.filter((b) => b["query"] === query);
  const named =
    own.length > 0
      ? own
      : shown.filter(
          ({ based_on, body }) =>
            (Array.isArray(based_on) && based_on.includes(query)) ||
            (typeof body === "string" && body.includes(`{{${query}.`)),
        );
  return [...new Set(named.map((b) => b["title"] as string))];
}
