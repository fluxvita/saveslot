// Copies of a value deletions carried out left behind (04-contract-types §8.4 `left_values`), on
// logs 0.6.1 wrote and imported here (left-values-sample-make.test.ts made
// packages/test-backend/fixtures/left-values/v0.6.1/): each block holding a deleted value is
// reported, with its kind, and nothing else is.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  createOpsContext,
  importIntoStaging,
  logVerify,
} from "@fluxvita/saveslot-kernel";
import { valuesLeftBehind } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 180_000;
const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/left-values/v0.6.1");
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const NOW = "2027-06-01T08:00:00.000Z";
const held = JSON.parse(readFileSync(join(SAMPLES, "held.json"), "utf8")) as Record<
  string,
  string[]
>;
let s: ReusableStore;
beforeAll(async () => {
  s = await openReusable("saveslot-left-values-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
}, T);

/** What `log.verify` gives of the sample, as `<seq> <path>`, each list in order. */
async function reported(name: string) {
  const lines = gunzipSync(readFileSync(join(SAMPLES, `${name}.ndjson.gz`)))
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");
  const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(lines) });
  await appendImportEvent(s.store, {
    user: USER as never,
    tenant: TENANT as never,
    manifest,
    now: NOW as never,
  });
  const r = await logVerify(
    s.store,
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: "t",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: NOW,
      confirmation: null,
    }),
  );
  if (r.left_values === undefined || "failed" in r.left_values) throw new Error("not worked out");
  const { left, untold } = r.left_values;
  return { left, untold };
}
const kindOf = (path: string) => {
  const head = path.split("/")[0];
  return head === "fields"
    ? "carried"
    : head === "results" || head === "restated"
      ? head
      : "entries";
};
const listed = (name: string) =>
  (held[name] ?? []).map((x) => {
    const [seq, path] = x.split(" ") as [string, string];
    return { seq: Number(seq), path, copy: kindOf(path) };
  });
/** Another write states the word: its copies are not a deleted value's. */
const stillSaid = (name: string) => name.startsWith("said-again");

it.each(Object.keys(held).filter((x) => x !== "converted-written-none"))(
  "%s",
  async (name) => {
    expect(await reported(name)).toEqual({ left: stillSaid(name) ? [] : listed(name), untold: [] });
  },
  T,
);

it(
  "the field converted and written again since: whether that write states the value is not told",
  async () => {
    expect(listed("converted-written-none").length).toBeGreaterThan(0);
    expect(await reported("converted-written-none")).toEqual({
      left: [],
      untold: listed("converted-written-none"),
    });
  },
  T,
);

it(
  "a copy a pending deletion lists: not left behind, that deletion clears it",
  async () => {
    const { left } = await reported("carried-none");
    expect(left).toHaveLength(1);
    await s.store.write(async (tx) => {
      await tx.query("INSERT INTO pending_blocks (seq, path, deletion_seq) VALUES ($1, $2, 1)", [
        left[0]?.seq,
        left[0]?.path,
      ] as never);
    });
    expect(await s.store.read((tx) => valuesLeftBehind(tx))).toEqual({ left: [], untold: [] });
  },
  T,
);

it("the samples have every kind of copy", () => {
  const kinds = Object.keys(held)
    .filter((x) => !stillSaid(x))
    .flatMap((x) => listed(x).map((y) => y.copy));
  expect([...new Set(kinds)].sort()).toEqual(["carried", "entries", "restated", "results"]);
});
