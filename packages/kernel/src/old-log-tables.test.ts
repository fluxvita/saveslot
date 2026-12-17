// Storage format 6 keeps the log in `log_events` and `log_content`; format 5's `events` and
// `content` are read by the step to format 6 alone and dropped at its end (02-architecture §8
// «The log's tables in the 5 → 6 step»). SQL naming the old tables anywhere else would fail on every store of
// format 6, or test a table no store has. This scans every package's source, tests included, for
// SQL naming `events` or `content` as a table, and holds each file to the allow-list below:
// code and tests that work on a store of format 5 on purpose. Counted, so a new use in a listed
// file is not let in with the others.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { code, literals } from "./source-sql.fixture.ts";

const PACKAGES = join(import.meta.dirname, "..", "..");

/** Every TypeScript file under each package's `src`, by path from `packages`. */
function files(): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = join(dir, e.name);
      if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(p);
      return e.name.endsWith(".ts") ? [p] : [];
    });
  return readdirSync(PACKAGES, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((e) => {
      try {
        return walk(join(PACKAGES, e.name, "src"));
      } catch {
        return [];
      }
    })
    .map((p) => relative(PACKAGES, p))
    .sort();
}

const OLD = "(?:events|content)";
/**
 * SQL naming an old log table: after FROM, JOIN, INTO, UPDATE, TABLE or TRUNCATE (quoted or not,
 * qualified by its schema or not, with ONLY), as a `regclass` text, or in an `IN (…)` list of
 * names. Upper-case keywords, as all SQL here is written, so prose is not taken for it.
 */
const OLD_TABLE = new RegExp(
  [
    String.raw`\b(?:FROM|JOIN|INTO|UPDATE|TRUNCATE|TABLE(?:\s+IF\s+(?:NOT\s+)?EXISTS)?)\s+(?:ONLY\s+)?(?:"?public"?\s*\.\s*)?"?${OLD}"?(?![\w.])`,
    String.raw`'(?:public\.)?${OLD}'\s*::\s*regclass`,
    String.raw`regclass\(\s*'(?:public\.)?${OLD}'\s*\)`,
    String.raw`\bIN\s*\([^)]*'${OLD}'`,
  ].join("|"),
  "g",
);

/**
 * What any use `OLD_TABLE` finds holds as it is in the file: the first form whole, or a quoted
 * `'events'` or `'content'` (the other three). A literal is the file's text where it stands, and
 * comments are taken out only where they are, inside a template's `${…}` at most, which none of
 * these forms crosses. So a file without either is passed by on its raw text, without parsing it:
 * a few files are parsed, not the whole repository's.
 */
const MAYBE = new RegExp(
  [
    String.raw`\b(?:FROM|JOIN|INTO|UPDATE|TRUNCATE|TABLE(?:\s+IF\s+(?:NOT\s+)?EXISTS)?)\s+(?:ONLY\s+)?(?:"?public"?\s*\.\s*)?"?${OLD}"?(?![\w.])`,
    String.raw`'(?:public\.)?${OLD}'`,
  ].join("|"),
);

/** How many times the literals of `text` (comments taken out) name an old log table. */
function oldTableUses(text: string): number {
  if (!MAYBE.test(text)) return 0;
  let n = 0;
  for (const l of literals(code(text))) n += l.text.match(OLD_TABLE)?.length ?? 0;
  return n;
}

/** The files that name the old tables on purpose, with how many times, and why. */
const ALLOWED: Readonly<Record<string, { readonly uses: number; readonly why: string }>> = {
  "kernel/src/upgrade/log-tables.ts": {
    uses: 6,
    why: "the step to format 6: reads the old tables to copy and prove them, then drops them",
  },
  "kernel/src/upgrade/format-5.fixture.ts": {
    uses: 4,
    why: "makes a store of format 5 for the step's tests: creates and fills the old tables",
  },
  "store-pglite/src/backend.ts": {
    uses: 1,
    why: "the backup before an upgrade reads the last event of a store still of format 5",
  },
  "store-pglite/src/format-6-log-tables.test.ts": {
    uses: 4,
    why: "the step's tests: the store before it holds the old tables, and one case breaks the chain in them",
  },
  "store-pglite/src/format-6-upgrade.test.ts": {
    uses: 2,
    why: "the step refused on a format 5 store whose log has a tombstone, put in its old `events` table",
  },
  "daemon/src/previous-release.fixture.ts": {
    uses: 1,
    why: "a script run by a previous release, on the staging store it imported into: format 5 up to 0.3",
  },
  "store-pglite/src/previous-release-no-value.test.ts": {
    uses: 1,
    why: "a script run by the previous release, on its store of format 5",
  },
  "store-postgres/src/upgrade.test.ts": {
    uses: 3,
    why: "the step failing on PostgreSQL leaves the old tables: which log tables are there, and another session's lock on one and a view on one, which the drop meets",
  },
  "kernel/src/upgrade/format-6-order.test.ts": {
    uses: 2,
    why: "the step's last statements are the drops of the old tables",
  },
  "kernel/src/content-readers.test.ts": {
    uses: 1,
    why: "its own case: format 5's `content` is not a read of `log_content`",
  },
  "kernel/src/old-log-tables.test.ts": { uses: 15, why: "this test's own cases" },
};

describe("no SQL names format 5's log tables outside the step to format 6 and its tests", () => {
  it("each file naming `events` or `content` as a table is listed, as many times as it does", () => {
    const found: Record<string, number> = {};
    for (const f of files()) {
      const n = oldTableUses(readFileSync(join(PACKAGES, f), "utf8"));
      if (n > 0) found[f] = n;
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(ALLOWED).map(([f, a]) => [f, a.uses])));
  });

  it("finds the old tables however the SQL names them, and nothing else", () => {
    const n = (s: string) => oldTableUses(s);
    expect(n("q(`SELECT seq FROM events WHERE seq > $1`)")).toBe(1);
    expect(n('q("SELECT c.body FROM log_events e JOIN content c ON c.seq = e.seq")')).toBe(1);
    expect(n("q(`INSERT INTO content (seq, path) VALUES ($1, $2)`)")).toBe(1);
    expect(n("q(`UPDATE events SET actor = $1`)")).toBe(1);
    expect(n('q(`SELECT 1 FROM ONLY public."events"`)')).toBe(1);
    expect(n("q(`DROP TABLE IF EXISTS content`)")).toBe(1);
    expect(n("q(`SELECT to_regclass('public.events')`)")).toBe(1);
    expect(n("q(`SELECT 'content'::regclass`)")).toBe(1);
    expect(n("q(`SELECT t FROM pg_tables WHERE tablename IN ('log_events', 'events')`)")).toBe(1);
    expect(n("q(`SELECT 1 FROM events e JOIN content c ON c.seq = e.seq`)")).toBe(2);
    // Each use found is in the text as it is, so the raw check before parsing lets it through.
    for (const s of [
      'q(`SELECT 1 FROM ONLY public."events"`)',
      "q(`DROP TABLE IF EXISTS content`)",
      "q(`SELECT to_regclass('public.events')`)",
      "q(`SELECT t FROM pg_tables WHERE tablename IN ('log_events', $" + "{x}, 'events')`)",
    ])
      expect([s, MAYBE.test(s), n(s)]).toEqual([s, true, 1]);
    // The new tables, other names, prose and comments are not.
    expect(n("q(`SELECT seq FROM log_events`)")).toBe(0);
    expect(n("q(`SELECT 1 FROM log_content c JOIN events_seen s ON true`)")).toBe(0);
    expect(n("q(`SELECT 1 FROM t.content`)")).toBe(0);
    expect(n('throw new Error("the step copies events into content")')).toBe(0);
    expect(n("// SELECT seq FROM events")).toBe(0);
    expect(n("const events = await readEvents(tx);")).toBe(0);
  });
});
