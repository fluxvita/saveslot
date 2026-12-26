// A field may be named after a member every object inherits (`constructor`, `toString`, `valueOf`,
// `hasOwnProperty`). Where a value is read by a field's name, such a field with no value has none:
// a record a write makes needs it when it is required, and a subscription's target table keeps the
// connector's description of it when the host gave no label for it (#1737).

import { beforeEach, describe, expect, it } from "vitest";
import type { ConnectorCore } from "./index.ts";
import { ownValue, type TableDocument } from "./model.ts";
import { targetTable } from "./sync.ts";
import {
  call,
  connected,
  layoutDocument,
  newCore,
  type TestDatabase,
} from "./testing/core.fixture.ts";

let core: ConnectorCore;
let pg: TestDatabase;
let token: string;

const NAMES = ["constructor", "toString", "valueOf", "hasOwnProperty"] as const;

beforeEach(async () => {
  ({ core, pg } = await newCore());
  ({ token } = await connected(core, "acc_ada", "inst_named", "named-source"));
  const r = await call(core, "POST", "/v1/drafts", {
    token,
    body: layoutDocument("kinds", [
      {
        name: "things",
        kind: "base",
        description: "Things",
        time: { type: "none" },
        fields: [
          { name: "id", type: "text", required: true, description: "ID" },
          { name: "note", type: "text", required: true, description: "Note" },
          ...NAMES.map((name) => ({ name, type: "text", required: true, description: name })),
        ],
        external_key: ["id"],
      },
    ]),
  });
  expect(r.status).toBe(200);
});

const write = (id: string, set: Record<string, string>) =>
  call(core, "POST", "/v1/writes", {
    token,
    body: {
      ops: [{ intent: "update", table: "kinds.things", external_key: { id }, set }],
    },
  });

const all: Record<string, string> = Object.fromEntries([
  ["note", "n"],
  ...NAMES.map((n) => [n, "x"]),
]);
const without = (name: string): Record<string, string> =>
  Object.fromEntries(Object.entries(all).filter(([k]) => k !== name));

async function kept(id: string): Promise<number> {
  const { rows } = await pg.query<{ n: string }>(
    "select count(*)::text as n from connector_core.records where record_key = $1",
    [JSON.stringify([id])],
  );
  return Number(rows[0]?.n);
}

it("control: every required field given is taken", async () => {
  expect((await write("all", all)).status).toBe(200);
  expect(await kept("all")).toBe(1);
});

it("control: a required field of an ordinary name left out is refused", async () => {
  const r = await write("no-note", without("note"));
  expect(r.status).toBe(422);
  expect(r.body).toMatchObject({
    error: { details: [{ field: "note", code: "required_missing" }] },
  });
  expect(await kept("no-note")).toBe(0);
});

it.each(NAMES)("a required field named %s left out is refused", async (name) => {
  const r = await write(`no-${name}`, without(name));
  expect(r.status).toBe(422);
  expect(r.body).toMatchObject({ error: { details: [{ field: name, code: "required_missing" }] } });
  expect(await kept(`no-${name}`)).toBe(0);
});

describe("a subscription's target table", () => {
  const source = {
    name: "things",
    kind: "base",
    description: "Things",
    time: { type: "none" },
    fields: [
      { name: "id", type: "text", required: true, description: "ID" },
      { name: "note", type: "text", description: "the note" },
      ...NAMES.map((name) => ({ name, type: "text", description: `the ${name}` })),
    ],
    external_key: ["id"],
  } as unknown as TableDocument;
  const described = (labels: Record<string, string>) =>
    Object.fromEntries(
      (
        targetTable(source, ["note", ...NAMES], "things", { fields: labels }) as {
          fields: { name: string; description: unknown }[];
        }
      ).fields.map((f) => [f.name, f.description]),
    );

  it("a field with no label keeps the connector's description, whatever its name", () => {
    expect(described({ id: "Identifier" })).toMatchObject({
      id: "Identifier",
      note: "the note",
      ...Object.fromEntries(NAMES.map((n) => [n, `the ${n}`])),
    });
  });

  it("a label given for such a field is taken", () => {
    expect(described({ constructor: "Built by" })).toMatchObject({ constructor: "Built by" });
  });
});

it("ownValue: a key the object has, not one it inherits", () => {
  expect(ownValue({ a: 1 }, "a")).toBe(1);
  expect(ownValue({ a: undefined }, "a")).toBeUndefined();
  for (const n of NAMES) expect(ownValue({}, n)).toBeUndefined();
  expect(ownValue({ constructor: "x" }, "constructor")).toBe("x");
});
