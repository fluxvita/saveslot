// A decision that cites an older source and records none of its own (09-event-format §5.1: `task`,
// `request_key` and `idempotency` go with every source the operation cites): once that source is
// deleted, they are gone from the decision's event. On this version's log, and on one 0.6.1 wrote
// (decision-citing-sample-make.test.ts made packages/test-backend/fixtures/decision-citing/v0.6.1/).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { appendImportEvent, importIntoStaging } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  type Any,
  cancel,
  carryOut,
  now,
  remove,
  replaysTheSame,
  restart,
  store,
  TENANT,
  USER,
  useStores,
} from "./testing/carried-value.fixture.ts";
import { CITED, decisionsCiting, OTHER } from "./testing/decision-citing.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";

const SAMPLE = join(import.meta.dirname, "../../test-backend/fixtures/decision-citing/v0.6.1");
useStores();

const LOGS: Record<string, () => Promise<Record<string, number>>> = {
  "this version's log": async () => {
    await restart();
    return decisionsCiting();
  },
  "a log of 0.6.1": async () => {
    await restart(600);
    const lines = gunzipSync(readFileSync(join(SAMPLE, "decisions.ndjson.gz")))
      .toString("utf8")
      .split("\n")
      .filter((l) => l !== "");
    const { manifest } = await importIntoStaging({ staging: store(), body: bodyOf(lines) });
    await appendImportEvent(store(), {
      user: USER as never,
      tenant: TENANT as never,
      manifest,
      now: now() as never,
    });
    return JSON.parse(readFileSync(join(SAMPLE, "heads.json"), "utf8"));
  },
};

/** The identifiers each decision's event still holds and no pending deletion lists. */
const identifiers = async (heads: Record<string, number>): Promise<Record<string, string[]>> => {
  const found = await store().read(async (tx) => {
    const r = await tx.query(
      `SELECT c.seq, c.path FROM log_content c
       WHERE c.path IN ('task', 'request_key', 'idempotency') AND c.body IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)
       ORDER BY c.path`,
    );
    return r.rows as Any[];
  });
  return Object.fromEntries(
    Object.entries(heads).map(([name, seq]) => [
      name,
      found.filter((x) => Number(x.seq) === seq).map((x) => x.path),
    ]),
  );
};

const ALL = {
  keep_effective: ["request_key", "task"],
  take_candidate: ["request_key", "task"],
  take_previous: ["request_key", "task"],
  "with a key": ["idempotency", "task"],
  "another source": ["request_key", "task"],
  "schema change": ["request_key", "task"],
};
const NONE = Object.fromEntries(Object.keys(ALL).map((name) => [name, []]));

describe.each(Object.keys(LOGS))("decisions citing an older source, %s", (which) => {
  const made = LOGS[which] as () => Promise<Record<string, number>>;

  it("deleting the source takes the identifiers of the decisions citing it, and of no other", async () => {
    const heads = await made();
    expect(await identifiers(heads)).toEqual(ALL);
    const first = await remove(CITED);
    const left = { ...NONE, "another source": ALL["another source"] };
    expect(await identifiers(heads)).toEqual(left);
    await replaysTheSame();
    await carryOut(first);
    expect(await identifiers(heads)).toEqual(left);
    await replaysTheSame();
    await carryOut(await remove(OTHER));
    expect(await identifiers(heads)).toEqual(NONE);
    await replaysTheSame();
  }, 240_000);

  it("cancelling the deletion gives them back", async () => {
    const heads = await made();
    await cancel(await remove(CITED));
    expect(await identifiers(heads)).toEqual(ALL);
    await replaysTheSame();
  }, 240_000);
});
