// What of a Spec another account is given when its Artifact is shared (12-artifacts/06-sharing
// «4. What the other account sees»): the blocks shown to it, the columns these bind, and the
// Spec with everything else taken out.

import { blockBindings, templateBindings } from "./bindings.ts";
import type { ArtifactSpec, Block, BlockType } from "./schema.ts";

/**
 * The block types given to another account. Each type is decided here: one added later does not
 * compile until it is, and one that acts for the owner (an action block) is `false`.
 */
const GIVEN: Readonly<Record<BlockType, boolean>> = {
  hero: true,
  section: true,
  stats: true,
  chart: true,
  table: true,
  cards: true,
  list: true,
  timeline: true,
  text: true,
  callout: true,
  insight: true,
  goals: true,
  calendar: true,
  board: true,
  spans: true,
  funnel: true,
};

/**
 * The top-level fields given to another account, but for `blocks`, given in part. Decided here as
 * the block types are: a field added to the Spec does not compile until it is.
 */
const TOP: Readonly<Record<Exclude<keyof ArtifactSpec, "blocks">, boolean>> = {
  spec_version: true,
  title: true,
  description: true,
  params: true,
  queries: false,
};

const given = (b: Block): boolean => GIVEN[b.type] && b.hidden !== true;

/**
 * The columns the blocks given bind, by query in the order of `queries`, each sorted; a query with
 * none is not in it. References in a body count. A query a block names and the Spec does not have
 * is left out.
 */
export function sharedColumns(spec: ArtifactSpec): Map<string, string[]> {
  const found = new Map<string, Set<string>>();
  const add = (query: string, column: string) => {
    const s = found.get(query) ?? new Set();
    s.add(column);
    found.set(query, s);
  };
  spec.blocks.forEach((b, i) => {
    if (!given(b)) return;
    const own = blockBindings(b, i);
    if (own.query !== undefined) for (const c of own.columns) add(own.query, c.column);
    for (const t of templateBindings(b, i)) add(t.query, t.bound.column);
  });
  const out = new Map<string, string[]>();
  for (const q of Object.keys(spec.queries)) {
    const s = found.get(q);
    if (s !== undefined) out.set(q, [...s].sort());
  }
  return out;
}

/**
 * The Spec as another account is given it: no queries, only the blocks given. The name of a query
 * that is not given is taken out of what is left (an insight's `based_on`, a block's `query` it
 * binds no column of).
 */
export function sharedView(spec: ArtifactSpec): Omit<ArtifactSpec, "queries"> {
  const names = sharedColumns(spec);
  const top = Object.entries(spec).filter(([k]) => TOP[k as keyof typeof TOP] === true);
  return {
    ...(Object.fromEntries(top) as Omit<ArtifactSpec, "queries" | "blocks">),
    blocks: spec.blocks.filter(given).map((b): Block => {
      if (b.type === "insight") return { ...b, based_on: b.based_on.filter((q) => names.has(q)) };
      if ("query" in b && b.query !== undefined && !names.has(b.query)) {
        const { query: _q, ...left } = b;
        return left as Block;
      }
      return b;
    }),
  };
}

/** The fields that hold words a reader sees, in the Spec and in its blocks. */
const WORDS: ReadonlySet<string> = new Set([
  "title",
  "description",
  "note",
  "body",
  "label",
  "groups",
]);

/**
 * The words of `sharedView`, with where each stands among them: what the share hash does not cover
 * and whoever sees the Artifact reads (12-artifacts/06-sharing «3. The share hash»). The layout and
 * the parameters' declarations are not in it.
 */
export function sharedWords(spec: ArtifactSpec): unknown {
  const words = (v: unknown): unknown[] =>
    v === null || typeof v !== "object"
      ? []
      : Object.entries(v).flatMap(([k, x]) => (WORDS.has(k) ? [[k, x]] : words(x)));
  const { params: _, blocks, ...top } = sharedView(spec);
  return [words(top), blocks.map((b) => [b.id, words(b)])];
}
