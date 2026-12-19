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
// What an entry holds is worked out from the history and the log, not from the rule. Its value is
// traced stretch by stretch to the write that gives the field there when the entry was given: the
// item's own write when it is a write left awaiting; otherwise the row's state then, the applied
// writes before the entry less those a deletion confirmed by then (and not cancelled) lists and
// less the write an undo takes back, the latest write that changed the value at that point giving
// it (a write of the value already there changes nothing). Each end of its interval is traced to
// the writes in play that start there or end there by their own `to`. Each write's stretch is the
// one the release recorded when it was written, checked against the history's own terms (an
// implicit start is the day the writes were made); one given "to the next change" ends at the next
// start, or fixed end, of another write in the state then. A write the release appended no value
// block for states nothing. A write is deleted when the log says so (its value block cleared);
// where the history's own texts say otherwise it is listed in `model_differs`. An entry with any
// part given by a deleted write is expected-to-clear; one wholly given by present writes is clean;
// one with a part that cannot be shown from the history and the log (no write gives it, the giver
// states another value, or writes of both kinds give an end) is unknown, and must not be owed.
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
  readonly cancel?: number;
  readonly seqs: readonly [number, number];
  /** A write: what its value block said when written; null when the release appended none. */
  readonly stated?: { path: string; status: string; valid?: unknown } | null;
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
/** A write that stated a value, as `judge` traces entries to it. */
interface W {
  readonly step: number;
  readonly text: string;
  /** Its `write.base` event, and its value block's address. */
  readonly seq: number;
  readonly key: string;
  readonly field: string;
  readonly row: string;
  readonly value: string;
  readonly applied: boolean;
  /** Its stretch, as the release recorded it (`hi` null: open). */
  readonly lo: string;
  readonly hi: string | null;
  /** Given "to the next change": its end moves with the row's state (see `judge`'s `end`). */
  readonly next: boolean;
  readonly deleted: boolean;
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
  /** Writes the log and the history's own steps disagree on, deleted or not (the log is taken). */
  model_differs: string[];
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

/** The day the histories' writes were made (the generator's context `now`): an implicit start. */
const TODAY = "2026-11-10";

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
  const date = (x: string) => (h.granularity === "instant" ? new Date(x).toISOString() : x);
  const eventIn = async (s: Step, type: string) => {
    const e = await q("SELECT seq FROM log_events WHERE type = $1 AND seq BETWEEN $2 AND $3", [
      type,
      s.seqs[0],
      s.seqs[1],
    ]);
    if (e.length !== 1)
      throw new Error(`${h.name}: ${e.length} ${type} in step ${steps.indexOf(s)}`);
    return n(e[0].seq);
  };

  // The deletions, in the order confirmed: where each was confirmed, the blocks its confirmation
  // lists, when it was cancelled (if it was).
  const dels: { at: number; lists: Set<string>; cancelledAt: number; texts: readonly string[] }[] =
    [];
  for (const s of steps)
    if (s.del !== undefined) {
      const at = await eventIn(s, "deletion.confirmed");
      const positions = parse(
        (await q("SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'", [at]))[0]
          ?.body ?? null,
      ) as { seq: number; path: string }[] | undefined;
      dels.push({
        at,
        lists: new Set((positions ?? []).map((x) => `${n(x.seq)} ${x.path}`)),
        cancelledAt: Number.POSITIVE_INFINITY,
        texts: s.del,
      });
    }
  steps.forEach((s, i) => {
    const d = s.cancel === undefined ? undefined : dels[s.cancel];
    if (d !== undefined) d.cancelledAt = Math.min(d.cancelledAt, steps[i]?.seqs[0] ?? 0);
  });
  const carriedTexts = new Set(
    steps.flatMap((s) => (s.exec === undefined ? [] : (dels[s.exec]?.texts ?? []))),
  );

  // The writes that stated a value (a write the release appended no value block for states
  // nothing), each with its stretch as the release recorded it, checked against the history's own
  // terms, and whether it is deleted: by the log (its value block cleared), not by the history.
  const writes: W[] = [];
  const modelDiffers: string[] = [];
  for (const [i, s] of steps.entries()) {
    if (s.w === undefined || s.stated === undefined || s.stated === null) continue;
    const st = s.stated;
    const seq = await eventIn(s, "write.base");
    const iv = (st.valid ?? {}) as { from?: string; to?: string };
    const wantFrom = s.from ?? TODAY;
    const agrees =
      iv.from !== undefined &&
      date(iv.from) === date(wantFrom) &&
      (s.to === "open"
        ? iv.to === undefined
        : s.to === "next"
          ? iv.to !== undefined && date(iv.to) > date(iv.from)
          : iv.to !== undefined && s.to !== undefined && date(iv.to) === date(s.to));
    if (!agrees)
      throw new Error(`${h.name}: ${s.w} stated ${JSON.stringify(iv)}, the history says otherwise`);
    const block = (
      await q("SELECT removed_by FROM log_content WHERE seq = $1 AND path = $2", [seq, st.path])
    )[0];
    const deleted = block?.removed_by !== null && block?.removed_by !== undefined;
    if (deleted !== (s.texts ?? [s.w]).every((t) => carriedTexts.has(t))) modelDiffers.push(s.w);
    writes.push({
      step: i,
      text: s.w,
      seq,
      key: `${seq} ${st.path}`,
      field: st.path.split("/")[1] as string,
      row: s.row ?? "r",
      value: canon(Object.values(s.set ?? {})[0]),
      applied: st.status === "applied",
      lo: date(iv.from as string),
      hi: iv.to === undefined ? null : date(iv.to),
      next: s.to === "next",
      deleted,
    });
  }
  /** A write a deletion confirmed before `G`, and not cancelled by then, lists: hidden at `G`. */
  const hiddenAt = (w: W, G: number) =>
    dels.some((d) => d.at < G && d.cancelledAt > G && d.lists.has(w.key));

  const r = await store.read((tx) => entriesLeftBehind(tx));
  const cands = await q(
    `SELECT c.seq, c.path, c.body, d.dep_event, d.dep_field FROM log_content c
     JOIN block_deps d ON d.seq = c.seq AND d.path = c.path
     WHERE c.removed_by IS NULL AND c.body IS NOT NULL AND c.path ~ '^proposed/[0-9]+$'
       AND (SELECT count(*) FROM block_deps x WHERE x.seq = c.seq AND x.path = c.path) = 1
     ORDER BY c.seq, c.path`,
  );
  const truth = new Map<string, "clear" | "clean" | "unknown">();
  for (const c of cands) {
    const G = n(c.seq);
    if (!inRange(G)) continue;
    const b = JSON.parse(c.body);
    const own = steps[stepOf(n(c.dep_event))];
    const row = own?.w !== undefined ? (own.row ?? "r") : own?.undo !== undefined ? "r" : undefined;
    const pool = writes.filter((w) => w.row === row && w.field === c.dep_field);
    // The item's own write, when it is a write left awaiting: its value is the proposal.
    const self = own?.w === undefined ? undefined : pool.find((w) => w.text === own.w);
    // The write an undo item takes back: not in the row's state it proposes.
    const undone = own?.undo === undefined ? undefined : pool.find((w) => w.text === own.undo);
    // The row's state when G was given: the applied writes before it, but those a pending or
    // carried-out deletion hid, and the undone write.
    const state = pool.filter(
      (w) => w.applied && w.seq < G && !hiddenAt(w, G) && w !== undone && w !== self,
    );
    // A stretch "to the next change" ends at the next start, or fixed end, of another write in
    // the state after its own start: with the writes a deletion hides gone, it reaches further.
    const end = (w: W) =>
      !w.next
        ? w.hi
        : ([...state, ...(self ? [self] : [])]
            .filter((x) => x !== w)
            .flatMap((x) => [x.lo, ...(x.next ? [] : [x.hi])])
            .filter((x): x is string => x !== null && x > w.lo)
            .sort()[0] ?? null);
    const covers = (w: W, t: string) => {
      const hi = end(w);
      return w.lo <= t && (hi === null || t < hi);
    };
    /** The write that gives the field at `t`: the latest that changed it there (a write of the
     * value already there changes nothing). */
    const giver = (t: string) => {
      if (self !== undefined && covers(self, t)) return self;
      let cur: W | undefined;
      for (const w of state)
        if (covers(w, t) && (cur === undefined || cur.value !== w.value)) cur = w;
      return cur;
    };
    const items: ("deleted" | "present" | "unknown")[] = [];
    const ivs = intervals(b.valid ?? b.seen_valid);
    if (ivs.length === 0 || !("value" in b)) items.push("unknown");
    for (const iv of ivs) {
      if (typeof iv.from !== "string") {
        items.push("unknown");
        continue;
      }
      const from = date(iv.from);
      const to = typeof iv.to === "string" ? date(iv.to) : null;
      // The value, stretch by stretch: cut at every start and end of the writes in play.
      const cuts = [
        ...new Set(
          [from, ...[...state, ...(self ? [self] : [])].flatMap((w) => [w.lo, end(w)])].filter(
            (x): x is string => x !== null && x >= from && (to === null || x < to),
          ),
        ),
      ].sort();
      for (const t of cuts) {
        const g = giver(t);
        items.push(
          g === undefined || g.value !== canon(b.value)
            ? "unknown"
            : g.deleted
              ? "deleted"
              : "present",
        );
      }
      // Each end: the writes in play that start there, or end there by their own `to`.
      for (const d of [from, to])
        if (d !== null) {
          const at = [...state, ...(self ? [self] : []), ...(undone ? [undone] : [])].filter(
            // A stretch "to the next change" ends where another starts: that one gives the end.
            (w) => w.lo === d || (!w.next && w.hi === d),
          );
          items.push(
            at.length === 0
              ? "unknown"
              : at.every((w) => w.deleted)
                ? "deleted"
                : at.every((w) => !w.deleted)
                  ? "present"
                  : "unknown",
          );
        }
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
    model_differs: modelDiffers,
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
  const importId = newImportId();
  await runImport({
    target: target.store,
    anchor,
    tenant: TARGET as never,
    importId,
    staging: staging.store,
    importSeq: ev.seq as never,
    importedUpto: ev.importedUpto as never,
    // The staging storage takes the target's place. A host then discards the storage it replaced,
    // sealed for the import where the storage seals (PostgreSQL); this test empties and reuses
    // it for the next sample, so its seal is lifted here, as discarding it would.
    swap: async () => {
      await (target.store as TenantStore).unseal?.(importId);
      return staging.store;
    },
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
                    ...(j.model_differs.length > 0 ? { model_differs: j.model_differs } : {}),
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
