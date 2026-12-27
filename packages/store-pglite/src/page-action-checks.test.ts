// What must hold between the events of a write made on the page of an Artifact (09-event-format
// §5.6 `page_action`, §5.7 `origin`), checked as the log is applied: in a new write, an import and
// a replay alike. No version writes these events yet, so they are appended by hand. Fictional data.

import {
  ApplyError,
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  type NewOperation,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const USER = `u_${"1".repeat(26)}`;
const SLOT = `sl_${"3".repeat(16)}`;
const ROW = `r_${"6".repeat(26)}`;
const NOW = "2026-11-11T08:00:00.000Z";

let live: ReusableStore;
beforeAll(async () => {
  live = await openReusable("saveslot-page-action-checks-");
}, T);
afterAll(async () => {
  await live?.close();
}, T);
beforeEach(async () => {
  await live.reset();
  await createTenant(
    live.store,
    createOpsContext({
      tenant: `tn_${"7".repeat(26)}`,
      actor: USER,
      trigger: null,
      task: "w",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: NOW,
      confirmation: null,
    }),
  );
}, T);

type Event = NewOperation["events"][number];
type Level = "user_stated" | "agent_inferred";
const ORIGIN = { artifact: `ar_${"5".repeat(16)}`, rev: 12 };
const TARGET = { table: "t1", row: ROW, intent: "update" };

/** A head of `ops` ops, each with a target unless said otherwise in `blocks` (`undefined`: none). */
const head = (ops: number, blocks: Record<string, unknown> = {}): Event => {
  const all: Record<string, unknown> = {
    ctx: {
      now: NOW,
      today: "2026-11-11",
      ruleset_version: 1,
      policy_version: 1,
      literal_checker: "literal@1",
    },
    request: { sv: 1, sv_basis: "explicit", op_count: ops },
    origin: ORIGIN,
    ...Object.fromEntries(Array.from({ length: ops }, (_, i) => [`ops/${i}/target`, TARGET])),
    ...blocks,
  };
  return {
    type: "write.head",
    slot: SLOT,
    blocks: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)),
  } as unknown as Event;
};
let source = 0;
const recorded = (target: object, content: object): Event =>
  ({
    type: "source.recorded",
    slot: SLOT,
    blocks: {
      target: { source_id: `s_${String(++source).padStart(16, "2")}`, ...target },
      ...content,
    },
  }) as unknown as Event;
const part = (op_index: number, level: Level, fields: object): Event =>
  recorded(
    { kind: "page_action", level, op_index },
    { request: { intent: "update", table: "body", row: ROW, ver: "21", ...fields } },
  );
const mine = (i: number, fields: object = { set: { weight: "72.4" } }) =>
  part(i, "user_stated", fields);
const preset = (i: number, fields: object = { set: { source: "manual" } }) =>
  part(i, "agent_inferred", fields);
const call = (op_index: number) =>
  recorded(
    { kind: "api_call", level: "agent_inferred", op_index },
    { request: { intent: "update" } },
  );
const said = () =>
  recorded({ kind: "user_message", level: "user_stated" }, { text: { text: "72.4" } });

/** Appends and applies the events: undefined when taken, or what refuses them and at which of them. */
async function applied(
  store: TenantStore,
  events: readonly Event[],
  /** The event (from the head, 0) whose `request` a deletion cleared before. */
  cleared?: number,
) {
  let first = 0;
  try {
    await store.write(async (tx) => {
      const op = await appendOperation(tx, { actor: USER, now: NOW, events } as NewOperation);
      first = op.op;
      if (cleared !== undefined)
        await tx.query(
          "UPDATE log_content SET body = NULL, checksum = NULL, checksum_text = NULL, removed_by = $1 WHERE seq = $1 AND path = 'request'",
          [first + cleared] as never,
        );
      await applyEvents(
        tx,
        op.events.map((e) => ({
          seq: e.seq,
          header: JSON.parse(e.header),
          blocks: new Map(
            e.blocks.map((b) => [b.path, { state: "present" as const, value: JSON.parse(b.body) }]),
          ),
        })) as never,
      );
    });
    return undefined;
  } catch (e) {
    if (!(e instanceof ApplyError)) throw e;
    return {
      reason: e.reason,
      at: e.seq - first,
      message: e.message.replace(/^.*page_action: /, ""),
    };
  }
}

describe("taken", () => {
  it.each<[string, () => Event[]]>([
    ["the person's part, then the preset one", () => [head(1), mine(0), preset(0)]],
    ["one part only, of either level", () => [head(2), mine(0), preset(1)]],
    ["several ops, in their order", () => [head(2), mine(0), preset(0), mine(1), preset(1)]],
    [
      "an op that entered no event, with no part",
      () => [head(2, { "ops/0/target": undefined }), mine(1)],
    ],
    [
      "a page's undo beside a page's write",
      () => [head(2, { "ops/1/target": { ...TARGET, intent: "revoke" } }), mine(0), call(1)],
    ],
    ["an origin with no part: an undo made on a page", () => [head(1), call(0)]],
    ["a write with no origin and no part", () => [head(1, { origin: undefined }), call(0)]],
    // The events say nothing of them: not checked.
    ["fields that are not the head's", () => [head(1), mine(0, { set: { other: "x" } })]],
  ])(
    "%s",
    async (_, events) => {
      expect(await applied(live.store, events())).toBeUndefined();
    },
    T,
  );
});

describe("refused as an invalid event, at the source", () => {
  it.each<[string, number, string, () => Event[]]>([
    [
      "no origin",
      1,
      "not under a write.head with an origin",
      () => [head(1, { origin: undefined }), mine(0)],
    ],
    ["op_index not below op_count", 1, "op_index not below op_count", () => [head(1), mine(1)]],
    [
      "an op that entered no event",
      1,
      "of an op that entered no event",
      () => [head(2, { "ops/0/target": undefined }), mine(0)],
    ],
    [
      "two parts of one level",
      2,
      "not one user_stated part, then one agent_inferred part",
      () => [head(1), mine(0), mine(0, { set: { date: "2026-11-11" } })],
    ],
    [
      "a third part",
      3,
      "not one user_stated part, then one agent_inferred part",
      () => [head(1), mine(0), preset(0), preset(0, { set: { date: "2026-11-11" } })],
    ],
    [
      "the preset part first",
      2,
      "not one user_stated part, then one agent_inferred part",
      () => [head(1), preset(0), mine(0)],
    ],
    [
      "not in the order of the ops",
      2,
      "not in the order of the ops",
      () => [head(2), mine(1), mine(0)],
    ],
    [
      "a field set in both parts",
      2,
      "a field in both parts of an op",
      () => [head(1), mine(0), preset(0, { set: { weight: "72.4" } })],
    ],
    [
      "a field set in one part, unchanged in the other",
      2,
      "a field in both parts of an op",
      () => [head(1), mine(0), preset(0, { set: { source: "manual" }, noop: ["weight"] })],
    ],
    [
      "an api_call of the same op, after it",
      1,
      "beside an api_call of the same op",
      () => [head(1), mine(0), call(0)],
    ],
    [
      "an api_call of the same op, before it",
      2,
      "beside an api_call of the same op",
      () => [head(1), call(0), mine(0)],
    ],
    [
      "evidence in the same operation, after it",
      2,
      "evidence in the same operation",
      () => [head(1), mine(0), said()],
    ],
    [
      "evidence in the same operation, before it",
      1,
      "evidence in the same operation",
      () => [head(1), said(), mine(0)],
    ],
    [
      "a revoke's op",
      1,
      "of an undo or a revoke",
      () => [head(1, { "ops/0/target": { ...TARGET, intent: "revoke" } }), mine(0)],
    ],
    [
      "an undo's op",
      1,
      "of an undo or a revoke",
      () => [head(1, { "ops/0/revert": { undo_op: 1, include_later: false } }), mine(0)],
    ],
  ])(
    "%s",
    async (_, at, message, events) => {
      expect(await applied(live.store, events())).toEqual({ reason: "invalid", at, message });
    },
    T,
  );
});

it.each([1, 2])(
  "a field in both parts is not looked for when one of them (event %i) cannot be read; the rest is",
  async (cleared) => {
    const both = [head(1), mine(0), preset(0, { set: { weight: "72.4" } })];
    expect(await applied(live.store, both, cleared)).toBeUndefined();
    const levels = [head(1), mine(0), mine(0, { set: { date: "2026-11-11" } })];
    expect(await applied(live.store, levels, cleared)).toMatchObject({ reason: "invalid", at: 2 });
  },
  T,
);
