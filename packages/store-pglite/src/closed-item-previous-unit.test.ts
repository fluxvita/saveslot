// What a closed conflict says `take_previous` would have gone back to (04-contract-types §4.8
// `ConflictDetail.previous`) stays in the unit and precision of the version the item closed in,
// though a cancellation gives the value again in a later version. Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  pending,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"4".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let s: ReusableStore;
let clock = 0;
let sv = 0;
const dir = mkdtempSync(join(tmpdir(), "saveslot-closed-item-unit-"));
let anchors = 0;
beforeAll(async () => {
  s = await openReusable("saveslot-closed-item-unit-");
}, T);
afterAll(async () => {
  await s?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const ctx = () => {
  clock += 60_000;
  return createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 600_000,
    now: new Date(clock).toISOString(),
    confirmation: null,
  } as never);
};
const decide = async (id: string, decision: string) => {
  const { item_ver }: Any = await pending(s.store, ctx(), { id } as never);
  await resolve(s.store, ctx(), { id, decision, item_ver } as never);
};

const TIME = {
  none: { type: "none" },
  event: { type: "event", field: "on" },
  state: { type: "state", granularity: "date" },
};
type Kind = keyof typeof TIME;

/** The next version: the amount in `unit`, with `scale` decimals. */
const amountIn = async (kind: Kind, unit: string, scale: number) => {
  const { item }: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: sv === 0 ? null : sv,
      timezone: "UTC",
      tables: [
        {
          name: "parcels",
          kind: "base",
          description: "parcels",
          time: TIME[kind],
          fields: [
            ...(kind === "event"
              ? [{ name: "on", type: "date", required: true, description: "day" }]
              : []),
            {
              name: "amount",
              type: "quantity",
              unit,
              scale,
              rounding: "half_up",
              description: "amount",
            },
          ],
        },
      ],
    },
  } as never);
  if (item !== undefined) await decide(item.id, "confirm");
  sv += 1;
};

beforeEach(async () => {
  await s.reset();
  clock = Date.UTC(2026, 10, 5, 8);
  sv = 0;
  await createTenant(s.store, ctx());
}, T);

describe.each(["none", "event", "state"] as const)("a closed conflict on a row of %s", (kind) => {
  it.each([
    { later: "in g", switches: [["g", 3]] },
    {
      later: "in g, then in kg with fewer decimals",
      switches: [
        ["g", 3],
        ["kg", 2],
      ],
    },
  ] as const)(
    "keeps the value it would go back to as of its version, given again $later",
    async ({ switches }) => {
      await amountIn(kind, "kg", 3);
      let target: Any;
      const now = async (): Promise<Any> =>
        (
          (await query(s.store, ctx(), {
            table: "parcels",
            ...target,
            ...(kind === "state" ? { valid_at: "2026-01-10" } : {}),
          } as never)) as Any
        ).rows[0];
      const send = async (op: Any, ver?: string): Promise<Any> => {
        const r: Any = await write(s.store, ctx(), {
          sv,
          evidence: [{ kind: "user_message", text: `said ${JSON.stringify(op)}` }],
          ops: [
            {
              table: "parcels",
              ...(target === undefined ? {} : { ...target, ver: ver ?? (await now()).ver }),
              ...op,
            },
          ],
        } as never);
        const { row, entity } = r.ops[0].target;
        target = kind === "state" ? { entity } : { row };
        return r;
      };
      const amount = (value: string, ver?: string) =>
        send(
          {
            intent: target === undefined ? "insert" : "correct",
            set: {
              amount: { value, unit: "kg" },
              ...(kind === "event" && target === undefined ? { on: "2026-01-04" } : {}),
            },
            ...(kind === "state" ? { valid_from: "2026-01-04" } : {}),
          },
          ver,
        );

      await amount("4.004");
      const second = await amount("5.005");
      const third = await amount("6.006");
      const undone = await send({ intent: "correct", revert: { undo: third.seq } });
      for (const i of undone.pending ?? []) await decide(i.id, "confirm");
      // The undo gave 5.005 back: the conflict's merge base.
      const base = await now();
      expect(base.values.amount).toEqual({ value: "5.005", unit: "kg" });
      await amount("7.007", base.ver);
      const late = await amount("8.008", base.ver);
      const id = JSON.stringify(late).match(/"item":"(pi_\w+)"/)?.[1] as string;
      expect(id).toBeDefined();
      await decide(id, "keep_effective");
      const previous = async () => {
        const { status, previous: p }: Any = await pending(s.store, ctx(), { id } as never);
        expect(status).toBe("resolved");
        return p.values ?? p.spans[0].values;
      };
      expect(await previous()).toMatchObject({ amount: { value: "5.005", unit: "kg" } });

      for (const [unit, scale] of switches) await amountIn(kind, unit, scale);
      const [source] = (
        await s.store.read((tx) =>
          tx.query<{ id: string }>(
            `SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq
             WHERE e.op = $1`,
            [second.seq],
          ),
        )
      ).rows;
      const { binding }: Any = await previewDeletion(s.store, { sources: [source?.id] } as never);
      const anchor = openFileAnchorStore(join(dir, `${++anchors}.json`));
      const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: "dc_parcel",
      } as never);
      await cancelDeletion(s.store, anchor, ctx(), {
        id: d.deletion.id,
        request: { content: "cancel" },
      } as never);
      expect(await previous()).toMatchObject({ amount: { value: "5.005", unit: "kg" } });
    },
    T,
  );
});
