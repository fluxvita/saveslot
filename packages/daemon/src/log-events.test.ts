// The service log's events are a fixed list (02-architecture §9 «The service log»): every event the server's
// code can write is in the spec's tables, and every event the tables list is one the code writes.
// The code is scanned, not run: the event names come as string literals in the calls that write
// them, and the few calls whose name is not a literal are listed here with where their names come
// from, so that a new one fails this case until its names are known. Both editions of the spec list
// the same names.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** Non-test source files under `dir`. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "testing" ? [] : sources(p);
    return e.name.endsWith(".ts") && !/\.(test|fixture)\.ts$/.test(e.name) ? [p] : [];
  });
}

/** The text without comments, string contents kept. */
const code = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");

const NAME = String.raw`"([a-z][a-z_.]*)"`;
/** A call writing an event named by a literal: `warn("x", …)`, `ctx.warn("x"…`, `warn?.("x"…`. */
const LITERAL = new RegExp(String.raw`\bwarn\??\.?\(\s*${NAME}`, "g");
/** A call writing one of two events: `warn(cond ? "x" : "y", …)`. */
const EITHER = new RegExp(String.raw`\bwarn\??\.?\(\s*[\w.]+\s*\?\s*${NAME}\s*:\s*${NAME}`, "g");
/** Any call writing an event: its first argument. */
const ANY = /\bwarn\??\.?\(\s*([^,)\s]+)/g;

/**
 * The calls whose event name is not a literal, by file and argument, and where their names come
 * from: a pattern over one file's code.
 */
const DYNAMIC: readonly {
  readonly file: string;
  readonly argument: string;
  readonly names: { readonly file: string; readonly pattern: RegExp };
}[] = [
  // The control database's upgrade events, as control-tables.ts tells them; a failed step is
  // written by run-server itself, as a literal.
  {
    file: "packages/daemon/src/run-server.ts",
    argument: "e.event",
    names: {
      file: "packages/service/src/control-tables.ts",
      pattern: new RegExp(String.raw`event:\s*${NAME}`, "g"),
    },
  },
  // A deletion due not carried out, the lines deletion-deferred.ts gives (the due scan's, in
  // run-server; an immediate whole slot's deletion deferred, in operations).
  ...["packages/daemon/src/run-server.ts", "packages/service/src/operations.ts"].map((file) => ({
    file,
    argument: "line.event",
    names: {
      file: "packages/service/src/deletion-deferred.ts",
      pattern: new RegExp(String.raw`event:\s*${NAME}`, "g"),
    },
  })),
  // The OAuth endpoints' failures, each named where its route calls `failed` or `pageOrError`.
  {
    file: "packages/server/src/oauth/routes.ts",
    argument: "event",
    names: {
      file: "packages/server/src/oauth/routes.ts",
      pattern: new RegExp(String.raw`\b(?:failed|pageOrError)\(\s*res,\s*ctx,\s*${NAME}`, "g"),
    },
  },
];

/** A tenant storage's events, forwarded to the service log by `cellBackend` (run-server.ts). */
const STORE_EVENTS = {
  dir: "packages/store-postgres/src",
  pattern: new RegExp(String.raw`onEvent\?\.\(\s*${NAME}`, "g"),
};

/** Events coming with a change not merged yet: neither in the code nor in the spec until then. */
const PENDING: Readonly<Record<string, string>> = {};

const matches = (text: string, re: RegExp): string[][] =>
  [...text.matchAll(re)].map((m) => m.slice(1).filter((x): x is string => x !== undefined));

/** The event names the code can write. */
function codeEvents(): Set<string> {
  const found = new Set<string>();
  const unknown: string[] = [];
  for (const pkg of ["daemon", "server", "service"]) {
    for (const f of sources(join(ROOT, "packages", pkg, "src"))) {
      const file = relative(ROOT, f);
      const text = code(readFileSync(f, "utf8"));
      for (const [name] of matches(text, LITERAL)) found.add(name as string);
      for (const names of matches(text, EITHER)) for (const n of names) found.add(n);
      for (const [arg] of matches(text, ANY)) {
        const a = arg as string;
        if (a.startsWith('"')) continue;
        // `cond ? "x" : "y"`: its names are taken above.
        if (/^[\w.]+$/.test(a) && text.includes(`warn(${a} ?`)) continue;
        if (
          /^[\w.]+\s*$/.test(a) &&
          new RegExp(`warn\\??\\.?\\(\\s*${a.replace(".", "\\.")}\\s*\\?`).test(text)
        )
          continue;
        const known = DYNAMIC.find((d) => d.file === file && d.argument === a);
        if (known === undefined) {
          unknown.push(`${file}: warn(${a}, …)`);
          continue;
        }
        const from = code(readFileSync(join(ROOT, known.names.file), "utf8"));
        const names = matches(from, known.names.pattern).map(([n]) => n as string);
        expect(names.length, `${known.names.file} names no event`).toBeGreaterThan(0);
        for (const n of names) found.add(n);
      }
    }
  }
  expect(unknown, "a call writes an event whose names this case does not know").toEqual([]);
  for (const f of sources(join(ROOT, STORE_EVENTS.dir))) {
    for (const [n] of matches(code(readFileSync(f, "utf8")), STORE_EVENTS.pattern)) {
      found.add(n as string);
    }
  }
  return found;
}

/** The event names a spec edition's «The service log» section lists in its tables' first column. */
function specEvents(file: string, heading: string): Set<string> {
  const text = readFileSync(join(ROOT, file), "utf8");
  const at = text.indexOf(heading);
  expect(at, `${file} has no section ${heading}`).toBeGreaterThanOrEqual(0);
  const rest = text.slice(at + heading.length);
  const end = rest.search(/\n#{2,3} /);
  const section = end < 0 ? rest : rest.slice(0, end);
  // The events' tables: a first cell that is one backticked name; the request line's fields table
  // is not an events' table, and its rows are left out by their header.
  const tables = section.split(/\n\s*\n/).filter((block) => /\|\s*`event`\s*\|/.test(block));
  return new Set(
    tables.flatMap((t) =>
      matches(t, /^\s*\|\s*`([a-z][a-z_.]*)`\s*\|/gm)
        .map(([n]) => n as string)
        // The header row's first cell.
        .filter((n) => n !== "event"),
    ),
  );
}

describe("the service log's events (02-architecture §9 «The service log»)", () => {
  const zh = specEvents("docs/zh-CN/spec/02-architecture.md", "### 服务日志（服务器模式）");
  const en = specEvents("docs/spec/02-architecture.md", "### Service log (server mode)");

  it("both editions list the same events, and enough of them to be the tables", () => {
    expect([...en].sort()).toEqual([...zh].sort());
    expect(zh.size).toBeGreaterThan(30);
    expect(zh.has("event")).toBe(false);
  });

  it("every event the code writes is listed, and every one listed is written", () => {
    const written = codeEvents();
    const notListed = [...written].filter((n) => !zh.has(n)).sort();
    const notWritten = [...zh].filter((n) => !written.has(n)).sort();
    expect({ notListed, notWritten }).toEqual({ notListed: [], notWritten: [] });
  });

  it("the events still to come are neither written nor listed yet", () => {
    const written = codeEvents();
    for (const [name, with_] of Object.entries(PENDING)) {
      expect({ name, with: with_, written: written.has(name), listed: zh.has(name) }).toEqual({
        name,
        with: with_,
        written: false,
        listed: false,
      });
    }
  });
});
