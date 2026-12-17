// A write's body read over HTTP (04-contract §1 «The encoding of values»): a JSON number keeps its text only in the
// field values, those of an op's `set`, `entity_key` and `external_key` and of its premises'
// `entity_key`; every other number reaches the kernel as a plain one.

import { isJsonNumber, keepNumberText } from "@fluxvita/saveslot-service";
import { describe, expect, it } from "vitest";
import { writeNumbers } from "./api.ts";

type R = Record<string, unknown>;

const body = writeNumbers(
  JSON.parse(
    JSON.stringify({
      sv: 3,
      ops: [
        {
          intent: "update",
          table: "accounts",
          entity_key: { acct: 1 },
          valid_from: "2026-12-01",
          set: { balance: 2, cost: { value: 3, unit: "CNY" } },
          premises: [{ table: "accounts", entity_key: { acct: 4 }, ver: 5, valid_during: [6, 7] }],
        },
        { intent: "update", table: "orders", external_key: { order_id: 8 }, set: { total: 9 } },
      ],
    }),
    keepNumberText,
  ) as R,
);
const ops = body["ops"] as R[];
const op = ops[0] as R;
const premise = (op["premises"] as R[])[0] as R;

describe("a write's body: number texts kept in its values only", () => {
  it("kept in set (a quantity's value too), entity_key, external_key and a premise's entity_key", () => {
    const set = op["set"] as R;
    expect(isJsonNumber(set["balance"])).toBe(true);
    expect(isJsonNumber((set["cost"] as R)["value"])).toBe(true);
    expect(isJsonNumber((op["entity_key"] as R)["acct"])).toBe(true);
    expect(isJsonNumber(((ops[1] as R)["external_key"] as R)["order_id"])).toBe(true);
    expect(isJsonNumber((premise["entity_key"] as R)["acct"])).toBe(true);
  });

  it("a plain number everywhere else: sv, and a premise's other keys", () => {
    expect(body["sv"]).toBe(3);
    expect(premise["ver"]).toBe(5);
    expect(premise["valid_during"]).toEqual([6, 7]);
  });
});
