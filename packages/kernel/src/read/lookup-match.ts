// `lookup`: from the words of `about` to one table (04-contract §10 `lookup` «Words are matched against four things»). Pure and
// deterministic: the names of slots, tables and fields, the aliases of tables and fields, the
// values of `enum` fields, and the values of counted `text` fields in the latest rows (read by the
// caller, ./hints.ts `countedValues`) take part; no description is read, no model.
//
// The weights of each kind are not in the specification (they are tuned by the evaluation); only
// two rules are: a table competes only with a word matched on its name, an alias of it, an `enum`
// value or a counted `text` value of it, and an answer is given only when exactly one such table
// scores highest.

import type { CompiledTable } from "@fluxvita/saveslot-contract-core";
import { foldCase } from "../request/index.ts";

/** What a word matched (04-contract-types §4.10 `LookupMatched`), by IDs inside the kernel. */
export interface WordMatch {
  readonly term: string;
  readonly kind:
    | "slot"
    | "table"
    | "table_alias"
    | "field"
    | "field_alias"
    | "enum_value"
    | "text_value";
  /** The field's ID, for `field`, `field_alias`, `enum_value`, `text_value`. */
  readonly field?: string;
  /** For `enum_value`: the value as declared; for `text_value`: the value as stored (NFC). */
  readonly value?: string;
  /**
   * For `text_value`: the words of `about` it covers, each as its `term` would be alone; every one
   * of them counts as matching it (04-contract §10 `lookup`).
   */
  readonly covers?: readonly string[];
}

/** The distinct values of a counted `text` field in the latest rows (./hints.ts `countedValues`). */
export interface TextValues {
  readonly field: string;
  readonly values: readonly string[];
}

/** A table that can be matched: the slot's name and the table as compiled. */
export interface MatchTable {
  readonly slot: string;
  readonly table: CompiledTable;
  /** Its counted `text` fields' values (04-contract §10 `lookup`); none: not read, or none. */
  readonly texts?: readonly TextValues[];
}

/** A table with the words that matched it, and its score. */
export interface Scored<T extends MatchTable = MatchTable> {
  readonly at: T;
  readonly matched: readonly WordMatch[];
  readonly score: number;
  /** A word matched its name, an alias of it, one of its `enum` values or a counted `text` value. */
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
  text_value: 3,
  field: 2,
  field_alias: 2,
  slot: 1,
};

const QUALIFYING: ReadonlySet<WordMatch["kind"]> = new Set([
  "table",
  "table_alias",
  "enum_value",
  "text_value",
]);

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

/** The words of `about` in order, each with the word as written there; repeats kept. */
function sequenceOf(text: string): { readonly word: string; readonly term: string }[] {
  const out: { word: string; term: string }[] = [];
  for (const part of text.split(/[^\p{L}\p{N}]+/u)) {
    if (part === "") continue;
    for (const m of part.matchAll(CJK_RUN)) out.push({ word: foldCase(m[0]), term: m[0] });
  }
  return out;
}

/** A value of a `text` field longer than this, in code points, is not matched (./hints.ts). */
const TEXT_VALUE_MAX = 40;

/**
 * Where a `text` value appears whole in `about` (04-contract §10 `lookup`): its words consecutive
 * among `about`'s, a run of Han, kana or Hangul as a substring of `about`'s run. Not the other way
 * round, and a value of one character is not used. The `about` words it covers, or none.
 */
export function textValueAt(
  value: string,
  about: readonly { readonly word: string; readonly term: string }[],
): readonly { readonly word: string; readonly term: string }[] | undefined {
  const n = [...value.trim()].length;
  if (n <= 1 || [...value].length > TEXT_VALUE_MAX) return undefined;
  const vw = wordsOf(value);
  if (vw.length === 0) return undefined;
  const same = (a: string, v: string) => (CJK.test(v) && CJK.test(a) ? a.includes(v) : a === v);
  for (let i = 0; i + vw.length <= about.length; i++) {
    if (vw.every((v, k) => same((about[i + k] as { word: string }).word, v)))
      return about.slice(i, i + vw.length);
  }
  return undefined;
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
  const sequence = tables.some((at) => (at.texts?.length ?? 0) > 0) ? sequenceOf(about) : [];
  // The first spelling of a word, as `termsOf` keeps it: a text value's term is its words'.
  const termOf = new Map(words.map(({ word, term }) => [word, term]));
  return tables.map((at) => {
    let slot = slotWords.get(at.slot);
    if (slot === undefined) {
      slot = wordsOf(at.slot);
      slotWords.set(at.slot, slot);
    }
    const t = tableWords(at.table);
    // By word of `about`: a text value is in the list of each word it covers.
    const byWord = new Map<string, WordMatch[]>();
    const add = (word: string, m: WordMatch) => byWord.set(word, [...(byWord.get(word) ?? []), m]);
    for (const { word, term } of words) {
      for (const m of matchesOn(word, term, t, slot)) add(word, m);
    }
    for (const f of at.texts ?? []) {
      for (const value of f.values) {
        const covered = textValueAt(value, sequence);
        if (covered === undefined) continue;
        const covers = covered.map((x) => termOf.get(x.word) ?? x.term);
        const m: WordMatch = { term: covers.join(" "), kind: "text_value", field: f.field, value };
        for (const w of new Set(covered.map((x) => x.word))) add(w, { ...m, covers });
      }
    }
    // Each match once, though a text value is listed under every word it covers.
    const seen = new Set<string>();
    const matched: WordMatch[] = [];
    for (const m of [...byWord.values()].flat()) {
      const key = JSON.stringify([m.term, m.kind, m.field ?? null, m.value ?? null]);
      if (seen.has(key)) continue;
      seen.add(key);
      matched.push(m);
    }
    // A word counts once on a table, by the best of what it matched there; a `text` value counts
    // once, however many words it covers (04-contract §10 `lookup`). The words whose best is a
    // text value are shared out among the values, the one covering most of them first.
    let total = 0;
    const fieldNames = new Map<string, string>(at.table.fields.map((f) => [f.id, f.name]));
    const valuesOf = new Map<string, WordMatch[]>();
    for (const [word, m] of byWord) {
      const other = Math.max(
        0,
        ...m.filter((x) => x.kind !== "text_value").map((x) => WEIGHTS[x.kind]),
      );
      const values = m.filter((x) => x.kind === "text_value");
      if (values.length === 0 || other >= WEIGHTS.text_value) total += other;
      else valuesOf.set(word, values);
    }
    const byValue = new Map<string, { field: string; value: string; words: string[] }>();
    for (const [word, values] of valuesOf) {
      for (const x of values) {
        const field = fieldNames.get(x.field ?? "") ?? "";
        const value = x.value ?? "";
        const key = JSON.stringify([x.field, value]);
        const have = byValue.get(key);
        if (have) have.words.push(word);
        else byValue.set(key, { field, value, words: [word] });
      }
    }
    const taken = new Set<string>();
    // More words first; as many: by field name, then by value, ascending.
    const order = [...byValue.values()].sort(
      (a, b) =>
        b.words.length - a.words.length ||
        (a.field < b.field ? -1 : a.field > b.field ? 1 : 0) ||
        (a.value < b.value ? -1 : a.value > b.value ? 1 : 0),
    );
    for (const { words } of order) {
      if (words.every((w) => taken.has(w))) continue;
      for (const w of words) taken.add(w);
      total += WEIGHTS.text_value;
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
