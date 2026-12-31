// Whether a tenant's derived tables are what their rules give (`checkDerived`; 06-cli §4.1
// `saveslot server tenant check-derived`), where a rule cannot be evaluated: alone, the tenant is
// not checked; beside a table that is behind, it is behind all the same. Fictional data.

import {
  checkDerived,
  loadRsql,
  schemaDraft,
  visibleSlots,
  write,
} from "@fluxvita/saveslot-kernel";
import { beforeAll, expect, it } from "vitest";
import { wrongPartitions } from "../../kernel/src/ops/wrong-partitions.ts";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  rows,
  s,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants(false);
beforeAll(() => loadRsql(), T);

const mass = (unit: string) => ({
  name: "load",
  type: "quantity",
  unit,
  scale: 2,
  description: "the load",
});
const TOTALS = {
  name: "totals",
  kind: "derived",
  description: "over the budget",
  rule: { sql: "SELECT max(load) AS top FROM budget", time_dependency: "none" },
  fields: [{ name: "top", description: "the largest" }],
};
const standing = (limitMs = 60_000) => checkDerived(s.store, { limitMs });

/** A unit changed under a rule, as an earlier release left it (#2099): the rule does not compile. */
const broken = async () => {
  await draft([budget([AMOUNT, mass("kg")], "none"), TOTALS]);
  await w("we said aaa", [
    {
      table: "budget",
      intent: "insert",
      set: { amount: "aaa", load: { value: "2.25", unit: "kg" } },
    },
  ]);
  // The definition then in effect, the base field alone in the other unit.
  const [x] = await rows(
    "SELECT seq, body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC LIMIT 1",
  );
  const compiled = JSON.parse(x.body);
  const load = compiled.tables
    .find((t: Any) => t.kind === "base")
    .fields.find((f: Any) => f.name === "load");
  load.unit = { code: "g", dimension: "mass", to_base: "1" };
  await s.store.write((tx) =>
    tx.query("UPDATE log_content SET body = $1 WHERE seq = $2 AND path = 'compiled'", [
      JSON.stringify(compiled),
      x.seq,
    ] as never),
  );
};
/** Another slot, with a stored derived table; its physical name. */
const another = async (): Promise<string> => {
  const stored = async () =>
    (
      await rows(
        "SELECT table_name AS t FROM information_schema.tables WHERE table_name LIKE 'd\\_%'",
      )
    ).map((x: Any) => x.t as string);
  const had = new Set(await stored());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "aux",
      timezone: "UTC",
      base_version: null,
      tables: [
        budget([text("amount", { required: true })], "none"),
        {
          name: "tally",
          kind: "derived",
          description: "how many",
          rule: {
            sql: "SELECT amount, count(*) AS n FROM budget GROUP BY amount",
            time_dependency: "none",
          },
          fields: ["amount", "n"].map((name) => ({ name, description: name })),
        },
      ],
    },
  } as never);
  await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "we said bbb" }],
    idempotency_key: "aux-1",
    ops: [{ table: "aux.budget", intent: "insert", set: { amount: "bbb" } }],
  } as never);
  const [made] = (await stored()).filter((t) => !had.has(t));
  return made as string;
};

it(
  "a rule left behind by a unit changed: not checked; with a slot that is behind, behind",
  async () => {
    await broken();
    await expect(
      s.store.read(async (tx) => {
        const [slot] = await visibleSlots(tx, { kind: "all" });
        return wrongPartitions(tx, slot?.compiled as never);
      }),
    ).rejects.toThrow("declared in kg, but it is in g");
    expect(await standing()).toBe("rule_failed");
    const tally = await another();
    expect(await standing()).toBe("rule_failed");
    await s.store.write((tx) => tx.exec(`DELETE FROM "${tally}"`));
    expect(await standing()).toBe("behind");
  },
  T,
);

it(
  "no time left: timed out, and nothing thrown",
  async () => {
    await another();
    expect(await standing()).toBe("right");
    expect(await standing(0)).toBe("timed_out");
  },
  T,
);
