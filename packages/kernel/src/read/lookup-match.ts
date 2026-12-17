// `lookup`: from the words of `about` to one table (04-contract §10 `lookup` «对词只用 schema 里已有的三样»). Pure and
// deterministic: only the names of slots, tables and fields, the aliases of tables and fields, and
// the values of `enum` fields take part; no description is read, no row, no model.
//
// The weights of each kind are not in the specification (they are tuned by the evaluation); only
// two rules are: a table competes only with a word matched on its name, an alias of it or an
// `enum` value of it, and an answer is given only when exactly one such table scores highest.

import type { CompiledTable } from "@fluxvita/saveslot-contract-core";
import { foldCase } from "../request/index.ts";

/** What a word matched (04-contract-types §4.10 `LookupMatched`), by IDs inside the kernel. */
export interface WordMatch {
  readonly term: string;
  readonly kind: "slot" | "table" | "table_alias" | "field" | "field_alias" | "enum_value";
  /** The field's ID, for `field`, `field_alias`, `enum_value`. */
  readonly field?: string;
  /** For `enum_value`: the value as declared. */
  readonly value?: string;
}

/** A table that can be matched: the slot's name and the table as compiled. */
export interface MatchTable {
  readonly slot: string;
  readonly table: CompiledTable;
}

/** A table with the words that matched it, and its score. */
export interface Scored<T extends MatchTable = MatchTable> {
  readonly at: T;
  readonly matched: readonly WordMatch[];
  readonly score: number;
  /** A word matched its name, an alias of it or one of its `enum` values. */
  readonly qualifies: boolean;
}

export type MatchOutcome<T extends MatchTable = MatchTable> =
  | { readonly status: "answered"; readonly best: Scored<T> }
  | { readonly status: "ambiguous"; readonly tied: readonly Scored<T>[] }
  | { readonly status: "no_match"; readonly closest: readonly Scored<T>[] };

/** The weight of each kind of match: in code and the fixed cases only (04-contract §10). */
export const WEIGHTS: Readonly<Record<WordMatch["kind"], number>> = {
  table: 4,
  table_alias: 4,
  enum_value: 3,
  field: 2,
  field_alias: 2,
  slot: 1,
};

const QUALIFYING: ReadonlySet<WordMatch["kind"]> = new Set(["table", "table_alias", "enum_value"]);

/** Han, kana and Hangul: compared as substrings, a run at a time. */
const CJK_RUN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
const CJK = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * The words of a text: folded by steps ① and ② of `keymatch@1` (NFKC, then simple case folding,
 * on its fixed Unicode version, not the runtime's), split at anything that is not a letter or a
 * digit (an underscore too, so names split at underscores), and a run of Han, kana or Hangul apart
 * from what is around it.
 */
export function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const part of foldCase(text).split(/[^\p{L}\p{N}]+/u)) {
    if (part === "") continue;
    for (const m of part.matchAll(CJK_RUN)) out.push(m[0]);
  }
  return out;
}

/**
 * The words of `about`, each with the word as written there (04-contract-types §4.10
 * `LookupMatched.term`): split as `wordsOf` splits, then each folded on its own; the first
 * spelling of a word kept when it comes again.
 */
export function termsOf(text: string): { readonly word: string; readonly term: string }[] {
  const out = new Map<string, string>();
  for (const part of text.split(/[^\p{L}\p{N}]+/u)) {
    if (part === "") continue;
    for (const m of part.matchAll(CJK_RUN)) {
      const word = foldCase(m[0]);
      if (!out.has(word)) out.set(word, m[0]);
    }
  }
  return [...out].map(([word, term]) => ({ word, term }));
}

/** An English word once more without a trailing `s`. */
const singular = (w: string) => (w.length > 2 && w.endsWith("s") ? w.slice(0, -1) : w);

/** Whether a word of `about` matches a word of a name, an alias or a value. */
export function wordMatches(a: string, b: string): boolean {
  const ca = CJK.test(a);
  const cb = CJK.test(b);
  if (ca || cb) return ca && cb && (a.includes(b) || b.includes(a));
  return a === b || singular(a) === b || a === singular(b);
}

/** Whether a word matches any of a text's words. */
const hits = (word: string, words: readonly string[]) => words.some((w) => wordMatches(word, w));

/** The words of a table's names, aliases and `enum` values, split once per compiled table. */
interface TableWords {
  readonly name: readonly string[];
  readonly aliases: readonly (readonly string[])[];
  readonly fields: readonly {
    readonly id: string;
    readonly name: readonly string[];
    readonly aliases: readonly (readonly string[])[];
    readonly values: readonly { readonly value: string; readonly words: readonly string[] }[];
  }[];
}

// Keyed by the compiled table, so a schema's names are split once, not once per word of `about`.
const tableWordsCache = new WeakMap<CompiledTable, TableWords>();

function tableWords(t: CompiledTable): TableWords {
  const cached = tableWordsCache.get(t);
  if (cached !== undefined) return cached;
  const made: TableWords = {
    name: wordsOf(t.name),
    aliases: (t.aliases ?? []).map(wordsOf),
    fields: t.fields.map((f) => ({
      id: f.id,
      name: wordsOf(f.name),
      aliases: (f.aliases ?? []).map(wordsOf),
      values:
        f.type === "enum" && "values" in f
          ? (f.values as readonly string[]).map((value) => ({ value, words: wordsOf(value) }))
          : [],
    })),
  };
  tableWordsCache.set(t, made);
  return made;
}

/** The matches of one word on one table; `term` is the word as written in `about`. */
function matchesOn(
  word: string,
  term: string,
  t: TableWords,
  slot: readonly string[],
): WordMatch[] {
  const out: WordMatch[] = [];
  if (hits(word, t.name)) out.push({ term, kind: "table" });
  if (t.aliases.some((a) => hits(word, a))) out.push({ term, kind: "table_alias" });
  if (hits(word, slot)) out.push({ term, kind: "slot" });
  for (const f of t.fields) {
    if (hits(word, f.name)) out.push({ term, kind: "field", field: f.id });
    else if (f.aliases.some((a) => hits(word, a)))
      out.push({ term, kind: "field_alias", field: f.id });
    for (const v of f.values) {
      if (hits(word, v.words)) out.push({ term, kind: "enum_value", field: f.id, value: v.value });
    }
  }
  return out;
}

/** Scores every table by the words of `about`. */
export function score<T extends MatchTable>(about: string, tables: readonly T[]): Scored<T>[] {
  const words = termsOf(about);
  const slotWords = new Map<string, readonly string[]>();
  return tables.map((at) => {
    let slot = slotWords.get(at.slot);
    if (slot === undefined) {
      slot = wordsOf(at.slot);
      slotWords.set(at.slot, slot);
    }
    const t = tableWords(at.table);
    const matched: WordMatch[] = [];
    let total = 0;
    for (const { word, term } of words) {
      const m = matchesOn(word, term, t, slot);
      if (m.length === 0) continue;
      matched.push(...m);
      // A word counts once on a table, by the best of what it matched there.
      total += Math.max(...m.map((x) => WEIGHTS[x.kind]));
    }
    return { at, matched, score: total, qualifies: matched.some((x) => QUALIFYING.has(x.kind)) };
  });
}

const fullName = (at: MatchTable) => `${at.slot}.${at.table.name}`;
const byName = (a: Scored, b: Scored) =>
  fullName(a.at) < fullName(b.at) ? -1 : fullName(a.at) > fullName(b.at) ? 1 : 0;

/** The tied tables listed at most, and the closest listed at most (04-contract §10). */
export const MAX_TIED = 5;
export const MAX_CLOSEST = 3;

/** One best qualifying table, the tied ones, or the closest of those that do not qualify. */
export function match<T extends MatchTable>(about: string, tables: readonly T[]): MatchOutcome<T> {
  const scored = score(about, tables);
  const qualifying = scored.filter((s) => s.qualifies);
  if (qualifying.length > 0) {
    const top = Math.max(...qualifying.map((s) => s.score));
    const tied = qualifying.filter((s) => s.score === top).sort(byName);
    const [best, second] = tied;
    if (best !== undefined && second === undefined) return { status: "answered", best };
    return { status: "ambiguous", tied: tied.slice(0, MAX_TIED) };
  }
  const closest = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || byName(a, b))
    .slice(0, MAX_CLOSEST);
  return { status: "no_match", closest };
}
