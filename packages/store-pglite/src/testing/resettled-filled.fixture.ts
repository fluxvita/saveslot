// A `values.resettled` on a row a schema switch filled a constant into, and a deletion on the row
// afterwards, for the tests of it (../resettled-filled-state.test.ts, ../resettled-filled-rows.test.ts).
// The event is written as `values.repair` writes it, with no value wrong: it opens the cells of the
// fields it lists again whether or not their values changed (09-event-format §5.14). Fictional values.

import { appendOperation, applyEvents, eventsOf } from "@fluxvita/saveslot-kernel";
import {
  AMOUNT,
  type Any,
  budget,
  draft,
  drop,
  end,
  FILLED,
  type Kind,
  now,
  type Op,
  rows,
  s,
  same,
  text,
  USER,
  w,
} from "./filled-constants.fixture.ts";

export const NOTE = text("note");

/** The IDs of the fields of the budget as it is now, by name. */
export async function fieldIds(): Promise<Record<string, string>> {
  const [c] = await rows<{ body: string }>(
    "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC LIMIT 1",
  );
  return Object.fromEntries(
    JSON.parse(c?.body as string).tables[0].fields.map((f: Any) => [f.name, f.id]),
  );
}

/** Settles the row again, as `values.repair` does, listing `fields`. */
export async function settleAgain(kind: Kind, id: string, fields: readonly string[]) {
  const ids = await fieldIds();
  await s.store.write(async (tx) => {
    const [slot] = (await tx.query<{ id: string }>("SELECT id FROM slots")).rows;
    const at = now();
    const o = await appendOperation(tx, {
      actor: USER as never,
      now: at as never,
      events: [
        {
          type: "values.resettled",
          v: 5,
          slot: slot?.id,
          blocks: {
            ctx: { now: at, today: at.slice(0, 10), ruleset_version: 1, policy_version: 1 },
            target: {},
            "rows/0": {
              table: "t1",
              [kind === "state" ? "entity" : "row"]: id,
              fields: fields.map((f) => ids[f] as string).sort(),
            },
          },
        } as never,
      ],
    });
    await applyEvents(tx, eventsOf(o));
  });
}

/** How the owner comes to have the constant: a field added, or one some requests gave and others did not. */
export const SHAPES = ["added", "given by the second", "given by the first"] as const;
export type Shape = (typeof SHAPES)[number];
export const LISTED = [["amount"], ["note"], ["owner"], ["amount", "note", "owner"]] as const;
export const GONE = ["said one", "said two"] as const;

/** A row two requests gave, `said one` and `said two`, filled, and settled again. Its ID. */
export async function filledAndSettled(
  kind: Kind,
  shape: Shape,
  fields: readonly string[],
): Promise<string> {
  await draft([budget(shape === "added" ? [AMOUNT, NOTE] : [AMOUNT, NOTE, text("owner")], kind)]);
  const from = (day: string): Op => (kind === "state" ? { valid_from: day } : {});
  const one = (
    await w("said one", [
      {
        table: "budget",
        intent: "insert",
        ...from("2026-10-01"),
        set: {
          amount: "a1",
          ...(shape === "given by the first" ? { owner: "o1" } : {}),
          ...(kind === "event" ? { on: "2026-10-01" } : {}),
        },
      },
    ])
  ).ops[0];
  await w("said two", [
    {
      table: "budget",
      ...one.target,
      ver: one.ver,
      intent: "update",
      ...from("2026-11-01"),
      set: {
        amount: "a2",
        note: "n2",
        ...(shape === "given by the second" ? { owner: "o2" } : {}),
      },
    },
  ]);
  await draft([budget([AMOUNT, NOTE, FILLED], kind)]);
  const id = one.target.entity ?? one.target.row;
  await settleAgain(kind, id, fields);
  await same();
  return id;
}

/** Deletes what was said and ends it each way given in turn: the log replays and imports to the same. */
export async function deleted(words: string, ...ends: ("executed" | "cancelled")[]) {
  for (const how of ends) {
    const d = await drop(words);
    await same();
    await end(how, d.id);
    await same();
  }
}
