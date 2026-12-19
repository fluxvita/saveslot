// The rule for entries carried-out deletions left behind (decision record
// residue-in-item-entries-from-carried-out-deletions.md, §3), judged on the fixed samples of §8:
// histories written by the releases before 0.5.0 themselves (entries-left-samples-make.test.ts
// made them, packages/test-backend/fixtures/entries-left/<tag>/), read by this version as a user
// would bring them over.
//
// - An export file (a release that carries deletions out): imported into an empty tenant through
//   the import's steps (`importIntoStaging`, the import's event, `runImport`); the deletions the
//   history's `exec` steps leave to this version (`late`), confirmed by the release and pending in
//   the file, are then carried out here, in step order. A deletion no `exec` step names stays
//   pending.
// - A store (`store.tar.gz`, a release that cannot carry deletions out): its directory opened by
//   this version, which upgrades it in place; then, history by history, the deletions its `exec`
//   steps name are carried out here, in step order (the release carried out none). A deletion no
//   `exec` step names stays pending. Each history's entries are those given in its events.
//
// What an entry holds is worked out from the history's own steps, not from the rule: its value is
// traced to the writes of the history on the entry's row and field that stated that value over a
// stretch meeting the entry's interval, each end of its interval to the writes that stated that
// date as a start or an end. A write the release appended no value block for (the value the row
// already had) states nothing in the log and is not counted. Where both deleted and present writes
// stated the value, the `sources` of the statement the entry copies decide, as the release recorded
// them: the latest present restatement of its item before it, else the item's own blocks, only
// where that statement gives the entry's value and interval as they are and no cleared restatement
// follows it. An entry holding something only deleted writes stated is expected-to-clear; one
// holding only what present writes stated is clean; any other is unknown, and must not be owed. A
// write is deleted when the deletions its history's `exec` steps carry out take every text it was
// given with.
//
// The gate (the record's §5), each part a list of counterexamples that must be empty: every entry
// judged owed is expected-to-clear; every expected-to-clear entry is judged owed or inconsistent
// (reported, not silently kept); every entry the history names in `clear` (one the rule can tell is
// owed) is judged owed. No release clears these entries yet; the gate is what a release that
// clears them would first have to pass, and it pins what this release reports (`log.verify`'s
// `left_in_entries`). Each sample's judgments are also pinned in `expected.json` beside it;
// SAVESLOT_ENTRIES_LEFT_EXPECTED=1 writes it anew instead of comparing.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  type AnchorStore,
  appendImportEvent,
  createOpsContext,
  createTenant,
  executeDeletion,
  importIntoStaging,
  newImportId,
  runImport,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { entriesLeftBehind } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgliteBackend } from "./backend.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: blocks read as JSON
type Any = any;
const T = 600_000;
const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/entries-left");
const WRITE = process.env["SAVESLOT_ENTRIES_LEFT_EXPECTED"] === "1";
/** The tenant the samples were written in (entries-left-samples-make.test.ts). */
const SOURCE = `tn_${"6".repeat(26)}`;
const TARGET = `tn_${"3".repeat(26)}`;
const USER = `u_${"7".repeat(26)}`;
const NOW = "2026-12-10T09:00:00.000Z";

/** A step of a history (entries-left-samples-make.test.ts `Step`), with its operation's `seq`s. */
interface Step {
  readonly w?: string;
  readonly set?: Record<string, unknown>;
  readonly from?: string;
  readonly to?: string;
  readonly row?: string;
  readonly texts?: readonly string[];
  readonly undo?: string;
  readonly del?: readonly string[];
  readonly exec?: number;
  readonly seqs: readonly [number, number];
}
interface Sample {
  readonly name: string;
  readonly fields?: readonly { name: string }[];
  readonly granularity?: string;
  readonly steps?: readonly Step[];
  readonly clear?: readonly { step: number; path: string; n?: number }[];
  /** The deletions the history leaves to this version, in the order to carry them out. */
  readonly late?: readonly string[];
  readonly file?: string;
  readonly slot?: string;
  /** The release could not run the history. */
  readonly error?: string;
}
interface Judged {
  owed: string[];
  inconsistent: string[];
  /** Entries holding something only deleted writes stated. */
  expected_to_clear: string[];
  /** Entries whose content could not be traced to one side. */
  unknown: string[];
  /** Entries of one dep the rule neither owes nor reports. */
  kept: string[];
  /** The history's `clear`, placed. */
  clear: string[];
  /** The gate's counterexamples. */
  counterexamples: string[];
}

const tags = existsSync(SAMPLES)
  ? readdirSync(SAMPLES).filter((d) => existsSync(join(SAMPLES, d, "histories.json")))
  : [];

const n = (x: unknown) => Number(x);
/** JSON with object keys sorted: equal values give equal text (the values here are text, booleans
 * and objects of text). */
const canon = (v: unknown): string =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? `{${Object.keys(v)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
        .join(",")}}`
    : Array.isArray(v)
      ? `[${v.map(canon).join(",")}]`
      : JSON.stringify(v ?? null);
const parse = (b: string | null) => (b === null ? undefined : (JSON.parse(b) as Any));
const intervals = (v: unknown): Any[] =>
  v === undefined || v === null ? [] : Array.isArray(v) ? v : [v];

/** What the entries of `h` hold, traced to its writes, and how the rule judges them. */
async function judge(store: TenantStore, h: Sample): Promise<Judged> {
  const steps = h.steps ?? [];
  const range: [number, number] = [
    steps[0]?.seqs[0] ?? 0,
    steps.at(-1)?.seqs[1] ?? Number.MAX_SAFE_INTEGER,
  ];
  const inRange = (seq: number) => seq >= range[0] && seq <= range[1];
  const stepOf = (seq: number) => steps.findIndex((s) => seq >= s.seqs[0] && seq <= s.seqs[1]);
  const q = (sql: string, p: unknown[] = []) =>
    store.read(async (tx) => (await tx.query(sql, p as never)).rows as Any[]);
  const block = async (seq: number, path: string) =>
    (
      await q("SELECT body, removed_by FROM log_content WHERE seq = $1 AND path = $2", [seq, path])
    )[0];

  // The writes, the deleted ones, and each write's field ID (the path of its blocks).
  const dels = steps.filter((s) => s.del !== undefined);
  const deletedTexts = new Set(
    steps.flatMap((s) => (s.exec === undefined ? [] : (dels[s.exec]?.del ?? []))),
  );
  const writes = await Promise.all(
    steps.flatMap((s, i) =>
      s.w === undefined
        ? []
        : [
            (async () => {
              const [key, value] = Object.entries(s.set ?? {})[0] as [string, unknown];
              const ids = await q(
                `SELECT DISTINCT split_part(c.path, '/', 2) AS id FROM log_content c
                 JOIN log_events e ON e.seq = c.seq
                 WHERE e.type = 'write.base' AND e.seq BETWEEN $1 AND $2 AND c.path LIKE 'fields/%'`,
                [s.seqs[0], s.seqs[1]],
              );
              // A write the release appended no value block for (the value it already had, over
              // a stretch that had it) states nothing in the log: no entry can hold it.
              if (ids.length === 0) return undefined;
              if (ids.length !== 1) throw new Error(`${h.name}: the field of ${s.w} (${key})`);
              return {
                step: i,
                field: ids[0].id as string,
                row: s.row ?? "r",
                value: canon(value),
                ends: [s.from, s.to].filter(
                  (x): x is string => x !== undefined && x !== "open" && x !== "next",
                ),
                // The stretch the write stated, open where it is (to its next change, at most).
                lo: s.from ?? null,
                hi: s.to === undefined || s.to === "open" || s.to === "next" ? null : s.to,
                deleted: (s.texts ?? [s.w as string]).every((t) => deletedTexts.has(t)),
              };
            })(),
          ],
    ),
  );
  const stated = writes.filter((w) => w !== undefined);
  const date = (x: string) => (h.granularity === "instant" ? new Date(x).toISOString() : x);
  const rowOfStep = (i: number) => {
    const s = steps[i];
    return s === undefined
      ? undefined
      : s.w !== undefined
        ? (s.row ?? "r")
        : s.undo !== undefined
          ? "r"
          : undefined;
  };
  /** The write a statement's `sources` name, following carried values through reverts. */
  const sourceWrite = async (
    sources: Any,
    at: number,
    field: string,
    depth = 0,
  ): Promise<number | undefined> => {
    if (!Array.isArray(sources) || sources.length !== 1 || depth > 8) return undefined;
    const x = sources[0];
    const event = x.carried !== undefined ? n(x.carried.event) : at;
    const i = stepOf(event);
    const s = steps[i];
    if (s?.w !== undefined) return i;
    if (s?.undo !== undefined && x.carried !== undefined) {
      const own = await block(event, `sources/${x.carried.field}/${x.carried.k}`);
      return sourceWrite(parse(own?.body ?? null), event, field, depth + 1);
    }
    return undefined;
  };

  const r = await store.read((tx) => entriesLeftBehind(tx));
  const cands = await q(
    `SELECT c.seq, c.path, c.body, d.dep_event, d.dep_field, d.dep_k FROM log_content c
     JOIN block_deps d ON d.seq = c.seq AND d.path = c.path
     WHERE c.removed_by IS NULL AND c.body IS NOT NULL AND c.path ~ '^proposed/[0-9]+$'
       AND (SELECT count(*) FROM block_deps x WHERE x.seq = c.seq AND x.path = c.path) = 1
     ORDER BY c.seq, c.path`,
  );
  const truth = new Map<string, "clear" | "clean" | "unknown">();
  for (const c of cands) {
    const G = n(c.seq);
    if (!inRange(G)) continue;
    const E = n(c.dep_event);
    const f = c.dep_field as string;
    const k = n(c.dep_k);
    const b = JSON.parse(c.body);
    const row = rowOfStep(stepOf(E));
    const ivs = intervals(b.valid ?? b.seen_valid);
    // A write can be where the value comes from only if what it stated meets the entry's interval.
    const meets = (w: (typeof stated)[number]) =>
      ivs.length === 0 ||
      ivs.some(
        (iv) =>
          (w.lo === null || typeof iv.to !== "string" || date(w.lo) < date(iv.to)) &&
          (w.hi === null || typeof iv.from !== "string" || date(iv.from) < date(w.hi)),
      );
    const same = stated.filter((w) => w.row === row && w.field === f);
    const side = (ws: typeof same) =>
      ws.length === 0 || ws.every((w) => !w.deleted)
        ? "present"
        : ws.every((w) => w.deleted)
          ? "deleted"
          : "both";
    const items: string[] = [];
    if ("value" in b) {
      let v = side(same.filter((w) => w.value === canon(b.value) && meets(w)));
      if (v === "both") {
        // The statement the entry copies, where the log shows it: the latest present restatement
        // of I before G, else I's own blocks, stating the entry's value and interval as they are,
        // with no cleared restatement after it (which may have been a later one); its `sources`
        // name the write.
        const rest = await q(
          `SELECT c.seq, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type IN ('deletion.confirmed', 'deletion.cancelled') AND c.path ~ '^restated/[0-9]+$'
             AND c.seq > $1 AND c.seq < $2 ORDER BY c.seq DESC`,
          [E, G],
        );
        const named = rest.find((x) => {
          const o = parse(x.body);
          return o !== undefined && n(o.event) === E && o.field === f && n(o.k) === k;
        });
        const at = named === undefined ? E : n(named.seq);
        const statement =
          named !== undefined
            ? JSON.parse(named.body)
            : {
                ...parse((await block(E, `fields/${f}/${k}`))?.body ?? null),
                ...(parse((await block(E, `span/${f}/${k}`))?.body ?? null) ?? {}),
                sources: parse((await block(E, `sources/${f}/${k}`))?.body ?? null),
              };
        const copied =
          "value" in statement &&
          canon(statement.value) === canon(b.value) &&
          canon(statement.valid ?? null) === canon(b.valid ?? b.seen_valid ?? null) &&
          !rest.some((x) => x.body === null && n(x.seq) > at);
        const w = copied ? await sourceWrite(statement.sources, E, f) : undefined;
        const found = stated.find((x) => x.step === w);
        v = found === undefined ? "unknown" : found.deleted ? "deleted" : "present";
      }
      items.push(v);
    }
    for (const iv of intervals(b.valid ?? b.seen_valid))
      for (const d of [iv.from, iv.to])
        if (typeof d === "string") {
          const s = side(same.filter((w) => w.ends.some((e) => date(e) === date(d))));
          items.push(s === "both" ? "unknown" : s);
        }
    truth.set(
      `${G} ${c.path}`,
      items.includes("deleted")
        ? "clear"
        : items.every((x) => x === "present")
          ? "clean"
          : "unknown",
    );
  }
  const keys = (xs: readonly { seq: unknown; path: string }[]) =>
    xs
      .map((x) => `${n(x.seq)} ${x.path}`)
      .filter((x) => truth.has(x))
      .sort();
  const owed = keys(r.owed);
  const inconsistent = keys(r.inconsistent);
  const of = (t: string) =>
    [...truth]
      .filter(([, v]) => v === t)
      .map(([x]) => x)
      .sort();
  // The history's `clear`, placed: path `path` of the n-th item event of step `step`'s operation.
  const clear: string[] = [];
  for (const c of h.clear ?? []) {
    const s = steps[c.step];
    const evs =
      s === undefined
        ? []
        : await q(
            "SELECT seq FROM log_events WHERE type LIKE 'item.%' AND seq BETWEEN $1 AND $2 ORDER BY seq",
            [s.seqs[0], s.seqs[1]],
          );
    const e = evs[c.n ?? 0];
    if (e === undefined) throw new Error(`${h.name}: no item event ${c.n ?? 0} in step ${c.step}`);
    clear.push(`${n(e.seq)} ${c.path}`);
  }
  const expected = of("clear");
  return {
    owed,
    inconsistent,
    expected_to_clear: expected,
    unknown: of("unknown"),
    kept: [...truth.keys()].filter((x) => !owed.includes(x) && !inconsistent.includes(x)).sort(),
    clear: clear.sort(),
    counterexamples: [
      ...owed
        .filter((x) => truth.get(x) !== "clear")
        .map((x) => `owed, not expected-to-clear: ${x}`),
      ...expected
        .filter((x) => !owed.includes(x) && !inconsistent.includes(x))
        .map((x) => `expected-to-clear, kept: ${x}`),
      ...clear.filter((x) => !owed.includes(x)).map((x) => `named in clear, not owed: ${x}`),
    ],
  };
}

const counts = (j: Judged) => ({
  expected_to_clear: j.expected_to_clear.length,
  owed: j.owed.length,
  inconsistent: j.inconsistent.length,
  kept: j.kept.length,
  unknown: j.unknown.length,
  clear: j.clear.length,
  counterexamples: j.counterexamples.length,
});

const carryOut = async (
  store: TenantStore,
  anchor: AnchorStore,
  tenant: string,
  ids: readonly string[],
) => {
  for (const id of ids)
    await executeDeletion(store, anchor, { tenant: tenant as never, id, now: NOW as never });
};

let target: ReusableStore;
let staging: ReusableStore;
let root = "";
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-left-samples-"));
  if (tags.some((t) => !existsSync(join(SAMPLES, t, "store.tar.gz")))) {
    target = await openReusable("saveslot-left-samples-target-");
    staging = await openReusable("saveslot-left-samples-staging-");
  }
}, T);
afterAll(async () => {
  await target?.close();
  await staging?.close();
  if (root !== "") rmSync(root, { recursive: true, force: true });
}, T);

/** `file` imported into an empty tenant as an import does it; the imported store and its anchor. */
async function imported(file: string): Promise<{ store: TenantStore; anchor: AnchorStore }> {
  await target.reset();
  await staging.reset();
  await createTenant(
    target.store,
    createOpsContext({
      tenant: TARGET,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 86_400_000,
      now: NOW,
      confirmation: null,
    }),
  );
  const anchor = openFileAnchorStore(join(mkdtempSync(join(root, "anchor-")), "anchor.json"));
  await anchor.advanceHighWater(TARGET as never, 1 as never);
  const lines = gunzipSync(readFileSync(file))
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");
  const s = await importIntoStaging({ staging: staging.store, body: bodyOf(lines, 65_536) });
  const ev = await appendImportEvent(staging.store, {
    user: USER as never,
    tenant: TARGET as never,
    manifest: s.manifest,
    now: NOW as never,
  });
  await runImport({
    target: target.store,
    anchor,
    tenant: TARGET as never,
    importId: newImportId(),
    staging: staging.store,
    importSeq: ev.seq as never,
    importedUpto: ev.importedUpto as never,
    swap: async () => staging.store,
  });
  return { store: staging.store, anchor };
}

for (const tag of tags) {
  const dir = join(SAMPLES, tag);
  const samples = JSON.parse(readFileSync(join(dir, "histories.json"), "utf8")) as Sample[];
  const expectedFile = join(dir, "expected.json");
  describe(`samples of ${tag}`, () => {
    it(
      "every owed entry is expected-to-clear, every expected-to-clear one reported; the judgments are those pinned",
      async () => {
        const got: Record<string, Judged | { skipped: string }> = {};
        if (existsSync(join(dir, "store.tar.gz"))) {
          const at = mkdtempSync(join(root, `${tag}-`));
          const r = spawnSync("tar", ["-xzpf", join(dir, "store.tar.gz")], { cwd: at });
          if (r.status !== 0) throw new Error(`tar: ${r.stderr}`);
          // Opened by this version: upgraded in place.
          const store = await new PgliteBackend().open({ kind: "pglite", dir: join(at, "tenant") });
          try {
            const anchor = openFileAnchorStore(join(at, "anchor.json"));
            for (const h of samples)
              if (h.error === undefined) await carryOut(store, anchor, SOURCE, h.late ?? []);
            for (const h of samples)
              got[h.name] =
                h.error !== undefined
                  ? { skipped: h.error.split("\n")[0] as string }
                  : await judge(store, h);
          } finally {
            await store.close();
          }
        } else
          for (const h of samples) {
            if (h.error !== undefined || h.file === undefined) {
              got[h.name] = { skipped: (h.error ?? "no file").split("\n")[0] as string };
              continue;
            }
            const { store, anchor } = await imported(join(dir, h.file));
            await carryOut(store, anchor, TARGET, h.late ?? []);
            got[h.name] = await judge(store, h);
          }
        const judged = Object.values(got).filter((j): j is Judged => "owed" in j);
        const total = judged.reduce(
          (a, j) => {
            for (const [k, v] of Object.entries(counts(j))) a[k] = (a[k] ?? 0) + v;
            return a;
          },
          {} as Record<string, number>,
        );
        const out = {
          summary: { histories: samples.length, judged: judged.length, ...total },
          histories: Object.fromEntries(
            Object.entries(got).map(([name, j]) => [
              name,
              "owed" in j
                ? {
                    owed: j.owed,
                    inconsistent: j.inconsistent,
                    expected_to_clear: j.expected_to_clear,
                    unknown: j.unknown,
                    kept: j.kept,
                  }
                : j,
            ]),
          ),
        };
        console.log(`${tag}: ${JSON.stringify(out.summary)}`);
        // The gate, then the pin.
        expect(
          Object.entries(got).flatMap(([name, j]) =>
            "owed" in j ? j.counterexamples.map((k) => `${name}: ${k}`) : [],
          ),
        ).toEqual([]);
        if (WRITE) writeFileSync(expectedFile, `${JSON.stringify(out, null, 2)}\n`);
        else expect(out).toEqual(JSON.parse(readFileSync(expectedFile, "utf8")));
      },
      T,
    );
  });
}

/**
 * What a sample file says beyond its content, as problems: a gzip header with a name, a time or an
 * operating system; in a tar archive, a resource-fork entry (`._*`), an owner other than root, or
 * an extended header (pax, GNU long names), where an archiver writes extended attributes; a store's
 * owner file (the time it was opened, a token) or its lock. A sample is committed to a public
 * repository: it must not carry the machine or the account it was made on.
 */
export function packagingProblems(name: string, file: Buffer): string[] {
  const out: string[] = [];
  if (file[3] !== 0) out.push(`${name}: gzip header flags ${file[3]}`);
  if (file.readUInt32LE(4) !== 0) out.push(`${name}: gzip header time`);
  if (file[9] !== 255) out.push(`${name}: gzip header operating system ${file[9]}`);
  if (!name.endsWith(".tar.gz")) return out;
  const tar = gunzipSync(file);
  const field = (h: Buffer, at: number, len: number) =>
    h
      .subarray(at, at + len)
      .toString("utf8")
      .replace(/\0.*$/s, "")
      .trim();
  for (let at = 0; at + 512 <= tar.length; ) {
    const h = tar.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    const path = `${field(h, 345, 155)}${field(h, 345, 155) === "" ? "" : "/"}${field(h, 0, 100)}`;
    const type = field(h, 156, 1);
    if (!["0", "5", ""].includes(type)) out.push(`${name}: ${path}: entry type ${type}`);
    if (/(^|\/)saveslot\.(owner|lock)$/.test(path))
      out.push(`${name}: ${path}: a store's own file`);
    if (path.split("/").some((p) => p.startsWith("._")))
      out.push(`${name}: ${path}: a resource-fork entry`);
    const owner = `${Number.parseInt(field(h, 108, 8) || "0", 8)}:${Number.parseInt(field(h, 116, 8) || "0", 8)} ${field(h, 265, 32)}:${field(h, 297, 32)}`;
    if (owner !== "0:0 root:root") out.push(`${name}: ${path}: owner ${owner}`);
    const size = Number.parseInt(field(h, 124, 12) || "0", 8);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

it("the sample files carry nothing of the machine or the account they were made on", () => {
  const problems: string[] = [];
  for (const tag of readdirSync(SAMPLES))
    for (const f of readdirSync(join(SAMPLES, tag)).filter((x) => x.endsWith(".gz")))
      problems.push(...packagingProblems(`${tag}/${f}`, readFileSync(join(SAMPLES, tag, f))));
  expect(problems).toEqual([]);
});
