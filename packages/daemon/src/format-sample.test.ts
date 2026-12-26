// Samples of a storage format (docs/zh-CN/process/decisions/data-compatibility.md §4.5): a local
// home written through the service, packed, and read again; and every sample kept in the
// repository opened by this version. `scripts/make-format-sample.ts` runs this file with
// SAVESLOT_FORMAT_SAMPLE_OUT to leave the packed sample there.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  initLocalHome,
  localReconcileScratch,
  sessionFile,
  TenantReconciler,
} from "@fluxvita/saveslot-service";
import { osFileLock, PgliteBackend } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type KernelCatalog,
  kernelCatalog,
} from "../../store-pglite/src/testing/kernel-catalog.fixture.ts";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import {
  CURRENT_FORMAT,
  expectedOf,
  ownerNamesIn,
  packLocalSample,
  REPO,
  SAMPLE_REVOKED,
  SAMPLE_SWITCHED,
  SAMPLES_DIR,
  type SampleExpected,
  sampledFormats,
  unpackLocalSample,
  writeSampleHistory,
} from "./format-sample.fixture.ts";
import { type RunningService, runService } from "./service.ts";

const T = 300_000;
/** Where the script wants the sample left; a temporary directory otherwise. */
const OUT = process.env["SAVESLOT_FORMAT_SAMPLE_OUT"];
const root = mkdtempSync(join(tmpdir(), "saveslot-format-sample-"));
const running: RunningService[] = [];

const serve = async (home: string): Promise<RunningService> => {
  const s = await runService({ home, version: "sample", signals: false, log: () => {} });
  running.push(s);
  return s;
};
const stop = async (s: RunningService) => {
  await s.stop();
  running.splice(running.indexOf(s), 1);
};

afterAll(async () => {
  for (const s of [...running]) await s.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

let created: KernelCatalog | undefined;
/** The kernel's tables of a store created at this version's format. */
async function createdCatalog(): Promise<KernelCatalog> {
  if (created !== undefined) return created;
  const s = await testBackend().open(
    { kind: "pglite", dir: join(root, "created") },
    { create: true },
  );
  try {
    created = await s.read((tx) => kernelCatalog(tx));
  } finally {
    await s.close();
  }
  return created;
}

/** Opens an unpacked sample with this version and checks it against what it must hold. */
async function readSample(home: string, expected: SampleExpected): Promise<void> {
  const s = await serve(home);
  try {
    const session = readFileSync(sessionFile(home), "utf8").trim();
    const now = await expectedOf(home, session, {
      switched: expected.switched === true,
      revoked: expected.revoked === true,
    });
    // Reads made since the sample was packed are more reads, and nothing else; the format it was
    // packed in is its own (a sample of an older one is upgraded when opened: checked below).
    expect({
      ...now,
      reads_at_least: expected.reads_at_least,
      storage_format: expected.storage_format,
    }).toEqual(expected);
    expect(now.reads_at_least).toBeGreaterThanOrEqual(expected.reads_at_least);
    const t = s.tenant;
    if (t === undefined) throw new Error("the sample's tenant is not open");
    // Opened by this version, the store is of this version's format.
    const format = await t.store.read(async (tx) => {
      const r = await tx.query<{ value: string }>(
        "SELECT value FROM meta WHERE key = 'storage_format'",
      );
      return Number(r.rows[0]?.value);
    });
    expect(format).toBe(CURRENT_FORMAT);
    // The kernel's tables, as a store created at this format has them: a column, index or
    // function a step leaves out, or adds otherwise, is told here (02-architecture §8 «The upgrade
    // mechanism»). This is what keeps a step that later changes join honest.
    expect(await t.store.read((tx) => kernelCatalog(tx))).toEqual(await createdCatalog());
    // The entity key index (format 6): rows for the keyed table's entities, each one's latest write
    // an operation of the log (not 0), each entity with its origin (`row_origins`). That the rows are
    // what a replay makes, `last_ver` included, is the comparison below (`entity_keys` is
    // compared, 02-architecture §8).
    const keys = await t.store.read(async (tx) =>
      (
        await tx.query<{ entity_id: string; table_id: string; last_ver: unknown }>(
          "SELECT entity_id, table_id, last_ver FROM entity_keys ORDER BY entity_id",
        )
      ).rows.map((x) => ({ ...x, last_ver: Number(x.last_ver) })),
    );
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      expect(k.last_ver).toBeGreaterThan(0);
      expect(k.last_ver).toBeLessThanOrEqual(expected.log_end);
    }
    const origins = new Set(
      await t.store.read(async (tx) =>
        (await tx.query<{ row_id: string }>("SELECT row_id FROM row_origins")).rows.map(
          (x) => x.row_id,
        ),
      ),
    );
    expect(keys.filter((k) => !origins.has(k.entity_id))).toEqual([]);
    // K12: the log replayed into an empty storage gives the tables the sample holds, their indexes
    // included (a sample of an older format: those its upgrade built).
    const r = await new TenantReconciler({
      scratch: localReconcileScratch({ home, backend: testBackend() }),
    }).reconcile(t.tenant, (fn) => fn(t.store));
    expect(r.mismatches).toEqual([]);
    expect(r.compared_to).toBe(expected.log_end);
    expect(r.tables.length).toBeGreaterThan(10);
  } finally {
    await stop(s);
  }
}

describe("a sample of the current storage format, local mode", () => {
  const home = join(root, "home");
  const out = OUT ?? join(root, "sample");
  let expected: SampleExpected;

  beforeAll(async () => {
    await initLocalHome({
      home,
      // Left for the repository: made as `saveslot init` makes a home, not from the tests' template.
      backend: OUT === undefined ? testBackend() : new PgliteBackend(),
      lock: osFileLock,
      now: new Date().toISOString(),
    });
    const s = await serve(home);
    expected = await writeSampleHistory(home, readFileSync(sessionFile(home), "utf8").trim(), {
      switched: SAMPLE_SWITCHED,
      revoked: SAMPLE_REVOKED,
    });
    await stop(s);
    packLocalSample(home, out, expected);
  }, T);

  it("holds what the history wrote", () => {
    expect(expected).toMatchObject({
      storage_format: CURRENT_FORMAT,
      expenses: {
        lunch: { date: "2026-11-02", amount: 54 },
        taxi: { date: "2026-11-02", amount: 32 },
        snack: { date: "2026-11-04", amount: 9 },
      },
      budget: { "2026-10-05": 5000, "2026-11-15": 4000 },
      rides: SAMPLE_SWITCHED ? {} : { "k-1": 12, "k-2": 21 },
      open_items: { conflict: 1, awaiting_confirmation: 1 },
    });
    expect(expected.switched).toBe(SAMPLE_SWITCHED ? true : undefined);
    expect(expected.expenses["coffee"]).toBeUndefined();
    expect(expected.reads_at_least).toBeGreaterThanOrEqual(6);
  });

  it(
    "packed and unpacked elsewhere, opens with the same values, and replays to the same tables",
    async () => {
      const copy = join(root, "unpacked");
      await readSample(copy, unpackLocalSample(out, copy));
    },
    T,
  );

  it("is packed without the name of the account that made it", () => {
    expect(ownerNamesIn(join(out, "home.tar.gz"))).toEqual([]);
  });
});

// None is kept until the first release's sample is added; then every format's is read.
const KEPT = sampledFormats("local");
describe.skipIf(KEPT.length === 0)("the samples kept in the repository, local mode", () => {
  it.each(KEPT)(
    "$name: opens with this version, with the values it was packed with",
    async ({ format, name }) => {
      const copy = join(root, `kept-${name.replace("/", "-")}`);
      const expected = unpackLocalSample(join(REPO, SAMPLES_DIR, name), copy);
      expect(expected.storage_format).toBe(format);
      await readSample(copy, expected);
    },
    T,
  );

  // The samples of formats 5 to 7 were packed with the names, and a sample is not replaced.
  it("those from format 8 on name no account in their archives; the older ones do", () => {
    for (const { format, name } of KEPT) {
      const names = ownerNamesIn(join(REPO, SAMPLES_DIR, name, "home.tar.gz"));
      expect(names.length > 0, name).toBe(format < 8);
    }
  });
});
