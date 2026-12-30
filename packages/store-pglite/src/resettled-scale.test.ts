// `values.resettled` on a log 0.6.0 wrote (./testing/resettled-sample.fixture.ts) in which a field
// got fewer decimals: rows put right, by the repair or by a deletion that lists them. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cancelDeletion,
  confirmDeletion,
  executeDeletion,
  pending,
  previewDeletion,
  repairValues,
  resolve,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, describe, expect, it } from "vitest";
import { takeFilledRows } from "./testing/filled-rows-taken.fixture.ts";
import {
  type Any,
  ctx,
  load,
  nextNow,
  passGracePeriod,
  put,
  type Row,
  reads,
  rowNow,
  rowsOf,
  s,
  sound,
  sql,
  TENANT,
  useResettledSample,
} from "./testing/resettled-sample.fixture.ts";

takeFilledRows();

useResettledSample();

// `narrow`: a rate of 1.34 corrected to 1.3 (`same`) or 1.36 (`differs`), or 1.3 corrected to 1.34 and
// that undone (`undone`), then one decimal. In the first and the last the rate reads right, and a
// value that does not comes back once what is over it, or what took it back, is deleted.
describe.each(["none", "event", "state"] as const)("the log narrow, a row of %s", (kind) => {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-resettled-narrow-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  /**
   * Deletes what `text` said, of the kind's row `title`: confirmed, then carried out, unless
   * `between` says that it cancelled it.
   */
  const deleted = async (
    title: string,
    last: string,
    between: (cancel: () => Promise<unknown>) => Promise<unknown>,
  ) => {
    const [source] = await sql(
      `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%"${kind} ${title} ${last}"%`],
    );
    const anchor = openFileAnchorStore(join(dir, `${++anchors}.json`));
    const { binding } = await previewDeletion(s.store, { sources: [source.id] } as never);
    const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: "dc_narrow",
    } as never);
    const cancel = () =>
      cancelDeletion(s.store, anchor, ctx(), {
        id: d.deletion.id,
        request: { content: "cancel" },
      } as never);
    if ((await between(cancel)) === true) return;
    passGracePeriod();
    await executeDeletion(s.store, anchor, {
      tenant: TENANT,
      id: d.deletion.id,
      now: nextNow(),
    } as never);
  };
  let anchors = 0;
  const rowOf = async (title: string) =>
    (await rowsOf()).find((x) => x.kind === kind && x.title === title) as Row;
  /** The fields the repairs in the log list for `r`. */
  const listedOf = async (r: Row) =>
    (
      await sql("SELECT body FROM log_content WHERE path LIKE 'rows/%' AND body LIKE $1", [
        `%${r.id}%`,
      ])
    ).map((x) => JSON.parse(x.body).fields);
  const both = (r: Row) => [[r.fields["amount"], r.fields["rate"]].sort()];

  it.each([
    { title: "same", last: "two", shown: ["amount"], right: "5000 1.3", after: "5000 1.3" },
    {
      title: "differs",
      last: "two",
      shown: ["amount", "rate"],
      right: "5000 1.4",
      after: "5000 1.3",
    },
    { title: "undone", last: "three", shown: ["amount"], right: "5000 1.3", after: "5000 1.3" },
  ])(
    "put right, then its last word deleted: $title, replayed and imported while pending and after",
    async ({ title, last, shown, right, after }) => {
      await load("narrow");
      const r = await rowOf(title);
      const list = await repairValues(s.store, ctx());
      // Shown are the fields that read wrong, now or as of earlier.
      expect(list.wrong.find((x) => (x.row ?? x.entity) === r.id)?.fields).toEqual(shown);
      await repairValues(s.store, ctx(), { confirm: list.confirm as string });
      expect(await listedOf(r)).toEqual(both(r));
      for (const x of await reads(r)) expect(x).toBe(right);
      await sound();
      await deleted(title, last, async () => {
        for (const x of await reads(r)) expect(x).toBe(after);
        await sound();
      });
      for (const x of await reads(r)) expect(x).toBe(after);
      expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
    },
  );

  /** The sample's tables with `fee` filled in, then with the amount in kg again and `fee` shorter. */
  const withFee = (base: number, step: "filled" | "shorter") => ({
    slot: "home",
    base_version: base,
    timezone: "UTC",
    tables: (["none", "event", "state"] as const).map((name) => ({
      name,
      kind: "base",
      description: name,
      time: {
        none: { type: "none" },
        event: { type: "event", field: "on" },
        state: { type: "state", granularity: "date" },
      }[name],
      fields: [
        { name: "title", type: "text", required: true, description: "title" },
        ...(name === "event"
          ? [{ name: "on", type: "date", required: true, description: "day" }]
          : []),
        {
          name: "amount",
          type: "quantity",
          scale: 3,
          rounding: "half_up",
          unit: step === "filled" ? "g" : "kg",
          description: "amount",
        },
        { name: "rate", type: "decimal", scale: 1, rounding: "half_up", description: "rate" },
        { name: "note", type: "text", description: "note" },
        {
          name: "fee",
          type: "decimal",
          required: true,
          scale: step === "filled" ? 2 : 1,
          rounding: "half_up",
          description: "fee",
          ...(step === "filled" ? { backfill: { const: "1.36" } } : {}),
        },
      ],
    })),
  });

  it.each(["carried out", "cancelled"])(
    "put right, a constant filled in, converted again, then its last word deleted: %s",
    async (end) => {
      await load("narrow");
      const { confirm } = await repairValues(s.store, ctx());
      await repairValues(s.store, ctx(), { confirm: confirm as string });
      for (const step of ["filled", "shorter"] as const) {
        const sv = Number((await sql("SELECT current_sv FROM slots"))[0].current_sv);
        const { item }: Any = await schemaDraft(s.store, ctx(), {
          document: withFee(sv, step),
        } as never);
        if (item === undefined) continue;
        const { item_ver }: Any = await pending(s.store, ctx(), { id: item.id } as never);
        await resolve(s.store, ctx(), { id: item.id, decision: "confirm", item_ver } as never);
      }
      const r = await rowOf("differs");
      const now = async () => {
        const { amount, rate, fee } = (await rowNow(r)).values;
        return `${amount.value} ${amount.unit} ${rate} ${fee}`;
      };
      expect(await now()).toBe("5 kg 1.4 1.4");
      await sound();
      await deleted("differs", "two", async (cancel) => {
        expect(await now()).toBe("5 kg 1.3 1.4");
        await sound();
        if (end === "cancelled") await cancel();
        return end === "cancelled";
      });
      expect(await now()).toBe(end === "cancelled" ? "5 kg 1.4 1.4" : "5 kg 1.3 1.4");
      expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
    },
  );

  const DELETED = [
    { title: "same", last: "two" },
    { title: "differs", last: "two" },
  ];
  /** The row's open cells of the two amounts: the operation that opened each, and its value. */
  const open = async (r: Row) =>
    (
      await sql(
        `SELECT rec_from, to_jsonb(v) ->> ('f_' || field_id) AS value FROM "${r.versions}" v
         WHERE row_id = $1 AND rec_to IS NULL AND field_id IN ($2, $3) ORDER BY field_id`,
        [r.id, r.fields["amount"], r.fields["rate"]],
      )
    ).map((c) => [Number(c.rec_from), Number(c.value)]);

  it.each(DELETED.flatMap((x) => ["carried out", "cancelled"].map((how) => ({ ...x, how }))))(
    "a deletion puts the row it lists right, and says so: $title, $how",
    async ({ title, last, how }) => {
      await load("narrow");
      const r = await rowOf(title);
      const saw = (await rowNow(r)).ver;
      const [source] = await sql(
        `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND c.body LIKE $1`,
        [`%"${kind} ${title} ${last}"%`],
      );
      const anchor = openFileAnchorStore(join(dir, `${++anchors}.json`));
      const p: Any = await previewDeletion(s.store, { sources: [source.id] } as never);
      const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding: p.binding,
        handle: "dc_narrow",
      } as never);
      // The amount read 5 g: its value changes, whatever becomes of the rate.
      const result = kind === "state" ? "resegmented" : "fields_reverted";
      for (const row of [p.preview.rows[0], d.rows[0]]) {
        expect(row.result).toBe(result);
        const after = kind === "state" ? row.after.spans.at(-1).values : row.after.values;
        expect([after.amount, after.rate]).toEqual([{ value: "5000", unit: "g" }, "1.3"]);
      }
      expect(d.rows[0].ver).not.toBe(saw);
      const listed = await sql(
        "SELECT path, body FROM log_content WHERE seq = $1 AND path LIKE 'results/0/%'",
        [d.seq],
      );
      const paths = listed.map((x) => x.path.split("/").slice(2, 4).join("/"));
      expect(paths).toEqual(
        expect.arrayContaining([`fields/${r.fields["amount"]}`, `fields/${r.fields["rate"]}`]),
      );
      for (const x of await reads(r)) expect(x).toBe("5000 1.3");
      expect(await open(r)).toEqual([
        [d.seq, 5000],
        [d.seq, 1.3],
      ]);
      await sound();
      if (how === "cancelled")
        await cancelDeletion(s.store, anchor, ctx(), {
          id: d.deletion.id,
          request: { content: "cancel" },
        } as never);
      else {
        passGracePeriod();
        await executeDeletion(s.store, anchor, {
          tenant: TENANT,
          id: d.deletion.id,
          now: nextNow(),
        } as never);
      }
      const rate = how === "cancelled" && title === "differs" ? "1.4" : "1.3";
      for (const x of await reads(r)) expect(x).toBe(`5000 ${rate}`);
      await sound();
      // Nothing is left to put right on the row, and the others are.
      const list = await repairValues(s.store, ctx());
      expect(list.wrong.filter((x) => (x.row ?? x.entity) === r.id)).toEqual([]);
      await repairValues(s.store, ctx(), { confirm: list.confirm as string });
      expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
    },
  );

  it("a deletion that lists no row puts none right: the row waits for the repair", async () => {
    await load("narrow");
    const r = await rowOf("undone");
    const before = await open(r);
    // What the undo says is deleted; the write it takes back stays taken back.
    await deleted("undone", "three", async () => {
      expect(await open(r)).toEqual(before);
      await sound();
    });
    expect(await open(r)).toEqual(before);
    await sound();
    const list = await repairValues(s.store, ctx());
    expect(list.wrong.find((x) => (x.row ?? x.entity) === r.id)?.fields).toEqual(["amount"]);
    await repairValues(s.store, ctx(), { confirm: list.confirm as string });
    for (const x of await reads(r)) expect(x).toBe("5000 1.3");
  });

  it.each(DELETED)(
    "a deletion on a row that reads right opens no cell but those whose giver changed: $title",
    async ({ title, last }) => {
      await load("narrow");
      const r = await rowOf(title);
      const list = await repairValues(s.store, ctx());
      await repairValues(s.store, ctx(), { confirm: list.confirm as string });
      const [amount] = await open(r);
      await deleted(title, last, async () => {
        const [now, rate] = await open(r);
        expect(now).toEqual(amount);
        expect(rate?.[0]).toBeGreaterThan(amount?.[0] as number);
        const [t] = await sql(
          `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type = 'deletion.confirmed' AND c.path = 'results/0/target' ORDER BY c.seq DESC LIMIT 1`,
        );
        const changed = title === "differs";
        expect(JSON.parse(t.body).outcome).toBe(
          !changed ? "sources_changed" : kind === "state" ? "resegmented" : "fields_reverted",
        );
      });
    },
  );

  it("the amount written again in the new unit, then put right: what it is over is settled too", async () => {
    await load("narrow");
    const r = await rowOf("differs");
    await put(r, { amount: { value: "7", unit: "g" } });
    const list = await repairValues(s.store, ctx());
    expect(list.wrong.find((x) => (x.row ?? x.entity) === r.id)?.fields).toEqual(["rate"]);
    await repairValues(s.store, ctx(), { confirm: list.confirm as string });
    expect(await listedOf(r)).toEqual(both(r));
    for (const x of await reads(r)) expect(x).toBe("7 1.4");
  });
});
