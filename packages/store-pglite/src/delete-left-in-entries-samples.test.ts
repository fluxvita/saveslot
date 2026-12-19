// The rule for entries carried-out deletions left behind (decision record
// residue-in-item-entries-from-carried-out-deletions.md, §3), judged on the fixed samples of §8:
// histories written by the releases before 0.5.0 themselves (entries-left-samples-make.test.ts
// made them, packages/test-backend/fixtures/entries-left/<tag>/), read by this version as a user
// would bring them over.
//
// - An export file (a release that carries deletions out): imported into an empty tenant through
//   the import's steps (`importIntoStaging`, the import's event, `runImport`); the deletions the
//   history leaves to this version, confirmed by the release and pending in the file, are then
//   carried out here.
// - A store (`store.tar.gz`, a release that cannot carry deletions out): its directory opened by
//   this version, which upgrades it in place, and every deletion the histories confirmed carried
//   out here, in the order confirmed; each history's entries are those given in its events.
//
// The gate (the record's §5): every entry judged owed holds one of its history's markers, a string of
// the content a carried-out deletion took away; one that holds none is a counterexample. No release
// clears these entries yet; the gate is what a release that clears them would first have to pass,
// and it pins what this release reports (`log.verify`'s `left_in_entries`). Each sample's owed and inconsistent entries, and its
// real residues (entries of one dep holding a marker), are pinned in `expected.json` beside it;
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

const T = 600_000;
const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/entries-left");
const WRITE = process.env["SAVESLOT_ENTRIES_LEFT_EXPECTED"] === "1";
/** The tenant the samples were written in (entries-left-samples-make.test.ts). */
const SOURCE = `tn_${"6".repeat(26)}`;
const TARGET = `tn_${"3".repeat(26)}`;
const USER = `u_${"7".repeat(26)}`;
const NOW = "2026-12-10T09:00:00.000Z";

interface Sample {
  readonly name: string;
  readonly markers: readonly string[];
  /** The deletions the history leaves to this version, in the order to carry them out. */
  readonly late?: readonly string[];
  readonly file?: string;
  readonly slot?: string;
  readonly seqs?: readonly [number, number];
  /** The release could not run the history. */
  readonly error?: string;
}
interface Judged {
  owed: string[];
  inconsistent: string[];
  /** Present entries of one dep holding a marker: what a clearing should take away. */
  residues: string[];
  /** Owed entries holding no marker: the gate's counterexamples. */
  counterexamples: string[];
}

const tags = existsSync(SAMPLES)
  ? readdirSync(SAMPLES).filter((d) => existsSync(join(SAMPLES, d, "histories.json")))
  : [];

/** The entries of `range` (by their event's `seq`; all when undefined) as the rule judges them. */
async function judge(
  store: TenantStore,
  markers: readonly string[],
  range?: readonly [number, number],
): Promise<Judged> {
  const inRange = (key: string) => {
    const seq = Number(key.split(" ")[0]);
    return range === undefined || (seq >= range[0] && seq <= range[1]);
  };
  const r = await store.read((tx) => entriesLeftBehind(tx));
  const props = await store.read(
    async (tx) =>
      (
        await tx.query<{ seq: unknown; path: string; body: string }>(
          `SELECT c.seq, c.path, c.body FROM log_content c
           WHERE c.removed_by IS NULL AND c.body IS NOT NULL AND c.path ~ '^proposed/[0-9]+$'
             AND (SELECT count(*) FROM block_deps d WHERE d.seq = c.seq AND d.path = c.path) = 1`,
        )
      ).rows,
  );
  const holds = new Map(
    props.map((p) => [`${Number(p.seq)} ${p.path}`, markers.some((m) => p.body.includes(m))]),
  );
  const keys = (xs: readonly { seq: unknown; path: string }[]) =>
    xs
      .map((x) => `${Number(x.seq)} ${x.path}`)
      .filter(inRange)
      .sort();
  const owed = keys(r.owed);
  return {
    owed,
    inconsistent: keys(r.inconsistent),
    residues: [...holds]
      .filter(([k, m]) => m && inRange(k))
      .map(([k]) => k)
      .sort(),
    counterexamples: owed.filter((k) => holds.get(k) !== true),
  };
}

const counts = (j: Judged) => ({
  owed: j.owed.length,
  inconsistent: j.inconsistent.length,
  residues: j.residues.length,
  residues_owed: j.residues.filter((k) => j.owed.includes(k)).length,
  residues_inconsistent: j.residues.filter((k) => j.inconsistent.includes(k)).length,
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
      "every owed entry holds deleted content; the judgments are those pinned",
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
                  : await judge(store, h.markers, h.seqs);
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
            got[h.name] = await judge(store, h.markers);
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
                ? { owed: j.owed, inconsistent: j.inconsistent, residues: j.residues }
                : j,
            ]),
          ),
        };
        console.log(`${tag}: ${JSON.stringify(out.summary)}`);
        // The gate.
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
 * an extended header (pax, GNU long names), where an archiver writes extended attributes. A sample
 * is committed to a public repository: it must not carry the machine or the account it was made on.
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
