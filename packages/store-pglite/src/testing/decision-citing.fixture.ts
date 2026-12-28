// Decisions whose only evidence is a source an earlier request recorded (`source_ref`): on a
// conflict, one of each kind, and on a schema change. Used by delete-decision-citing.test.ts, and by
// decision-citing-sample-make.test.ts on the code of an earlier release.

import { resolve, schemaDraft, write } from "@fluxvita/saveslot-kernel";
import { expect } from "vitest";
import { type Any, ctx, row, store } from "./carried-value.fixture.ts";

/** The numbers of the two older sources: every decision cites the first, but the last one. */
export const CITED = 901;
export const OTHER = 902;

const rows = async (q: string, p: unknown[] = []): Promise<Any[]> =>
  store().read(async (tx) => (await tx.query(q, p as never)).rows as Any[]);

/** A row of its own for each source, so that deleting one touches nothing the decisions are on. */
async function source(said: number): Promise<Any> {
  await write(store(), ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: `said ${said}.` }],
    ops: [{ table: "t", intent: "insert", set: { title: `row ${said}` } }],
  } as never);
  const [x] = await rows(
    `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%said ${said}.%`],
  );
  return { kind: "source_ref", id: x.id };
}

/** Makes the decisions on a store just emptied; the head of each, by name. */
export async function decisionsCiting(): Promise<Record<string, number>> {
  const r = await row("none");
  const cited = await source(CITED);
  const other = await source(OTHER);
  const heads: Record<string, number> = {};
  const last = async (name: string) => {
    const [x] = await rows("SELECT max(seq) AS seq FROM log_events WHERE type = 'item.resolved'");
    heads[name] = Number(x.seq);
  };
  let word = 0;
  const conflict = async (name: string, decision: string, more: Any) => {
    const seen = r.ver();
    await r.set(`first${++word}`);
    const late = await r.set(`late${word}`, { ver: seen, acknowledge: [] });
    await r.settle(late, decision, { evidence: [cited], ...more });
    await last(name);
  };
  await conflict("keep_effective", "keep_effective", {});
  await conflict("take_candidate", "take_candidate", { candidate: 0 });
  await conflict("take_previous", "take_previous", {});
  await conflict("with a key", "keep_effective", { idempotency_key: "a-key-of-the-caller" });
  await conflict("another source", "keep_effective", { evidence: [other] });
  const fields = [
    { name: "title", type: "text", required: true, description: "a title" },
    { name: "word", type: "text", description: "a word" },
    { name: "more", type: "text", required: true, description: "more", backfill: { const: "x" } },
  ];
  const table = { name: "t", kind: "base", description: "t", time: { type: "none" }, fields };
  const draft: Any = await schemaDraft(store(), ctx(), {
    document: { slot: "home", base_version: 1, timezone: "UTC", tables: [table] },
  } as never);
  expect(draft.outcome).toBe("pending");
  const { id, item_ver } = draft.item;
  await resolve(store(), ctx(), { id, item_ver, decision: "reject", evidence: [cited] } as never);
  await last("schema change");
  return heads;
}
