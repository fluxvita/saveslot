// Writes and decisions on a row a deletion or its cancellation gave a conflict item's candidates
// again (#1527), or left without the write that created it, against the reference evaluator
// (03-deletion «Cancelling a deletion and the grace period»; 09-event-format `item.refreshed`,
// `candidates/<k>`). Each sample is one of these shapes, built, not searched for:
//
// - `several` (either table): two or three candidates in one conflict item;
// - `end` (state table): a candidate whose interval ends where another write starts (`next_change`),
//   sometimes with a second candidate beside it;
// - `opens` (state table): a candidate over days another write changed and the start of the first,
//   which awaits a confirmation once that other write is deleted: the deletion opens its item;
// - `held` (the state table with both fields required, its only shape): a first write that gives an
//   end, then one write of each field up to it. The first deleted, no write creates the entity any
//   longer and the two hold it up (07-scope-v1 «The grace period of 24 hours, cancelling (without
//   checking the item version), writes and resends within the grace period»).
//
// The words of one of its writes are deleted (the shape's own victim in most samples); the deletion
// is left pending, carried out or cancelled. Then one to four steps: a write from the version now,
// a write from the version before the last step (a new candidate, joining the item or opening one),
// one of the decisions its item takes, a revoke of the whole. After every step the store, the same log
// replayed from empty and the reference given the same operations agree: the values and who gives
// them, the items in effect and the candidates open; a decision refused in the grace period is
// refused by both. At the end the log is exported and imported to the same tables.
//
// The counts at the end are of samples whose log holds candidates given again and a step judged
// after them, by shape and by how the deletion ended. Fictional data.

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  readBufferOf,
  reconcileLog,
  resolve as resolve$,
  WriteError,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { createSlotEvents, writeInTx } from "@fluxvita/saveslot-kernel/testing";
import { evaluateLog, type LogEntry } from "@fluxvita/saveslot-reference";
import { EVENT, enoughSamples, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { expectAsGiven, expectNoGuard } from "./testing/as-given.fixture.ts";
import {
  CHANGES,
  compiledOf,
  ENTITY,
  fromCells,
  itemsHeld,
  ROW,
  readable,
  run,
  storedItems,
  TENANT,
  USER,
} from "./testing/delete-log.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
const RUNS = propRuns(20);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261224
      : undefined;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const DAY = ["2026-11-02", "2026-11-04", "2026-11-06", "2026-11-08", "2026-11-10", "2026-11-12"];
type End = "pending" | "executed" | "cancelled";
type Step =
  | { readonly t: "write"; readonly f: "f2" | "f3"; readonly v: number; readonly d: number }
  | { readonly t: "stale"; readonly f: "f2" | "f3"; readonly v: number; readonly d: number }
  | {
      readonly t: "decide";
      readonly how: "keep_effective" | "take_candidate" | "take_previous";
      readonly pick: number;
    }
  | { readonly t: "revoke" };
interface Sample {
  readonly shape: "several" | "end" | "opens" | "held";
  /** `several`: how many candidates; the others: whether a second one stands beside. */
  readonly more: boolean;
  /** The first day of the candidates' interval, and whether a write of f3 comes in between. */
  readonly d: number;
  readonly note: boolean;
  /** Whose words are deleted: the shape's victim (0 to 5), or any of the writes. */
  readonly victim: number;
  readonly end: End;
  readonly steps: readonly Step[];
}
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constantFrom("write" as const, "stale" as const),
      f: fc.constantFrom("f2" as const, "f3" as const),
      v: fc.nat(3),
      d: fc.nat(3),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant("decide" as const),
      how: fc.constantFrom(
        "keep_effective" as const,
        "take_candidate" as const,
        "take_previous" as const,
      ),
      pick: fc.nat(2),
    }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("revoke" as const) }) },
);
const sample = (isState: boolean, both: boolean): fc.Arbitrary<Sample> =>
  fc.record({
    shape: both
      ? fc.constant("held" as const)
      : isState
        ? fc.constantFrom("several" as const, "end" as const, "opens" as const)
        : fc.constant("several" as const),
    more: fc.boolean(),
    d: fc.nat(1),
    note: fc.boolean(),
    victim: fc.nat(8),
    end: fc.constantFrom("pending" as const, "executed" as const, "cancelled" as const),
    steps: fc.array(step, { minLength: 1, maxLength: 4 }),
  });

const BOTH = { kind: "state", required: ["f2", "f3"] } as unknown as typeof STATE;

let main: ReusableStore;
let scratch: ReusableStore;
let spare: ReusableStore;
beforeAll(async () => {
  main = await openReusable("saveslot-regiven-prop-");
  scratch = await openReusable("saveslot-regiven-prop-scratch-");
  spare = await openReusable("saveslot-regiven-prop-spare-");
}, 180_000);
afterAll(async () => {
  for (const s of [main, scratch, spare]) await s?.close();
}, 180_000);

describe.each([
  { name: "event", schema: EVENT, isState: false },
  { name: "state", schema: STATE, isState: true },
  { name: "state, both fields required,", schema: BOTH, isState: true },
])("$name table", ({ name, schema, isState }) => {
  const id = isState ? ENTITY : ROW;
  const both = schema === BOTH;
  const seen: Record<string, number> = {};
  const count = (k: string) => {
    seen[k] = (seen[k] ?? 0) + 1;
  };

  async function check(p: Sample): Promise<void> {
    await main.reset();
    const store = main.store;
    let minute = 0;
    let ids = 0;
    const now = () =>
      new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
    const ctx = () =>
      createOpsContext({
        tenant: TENANT,
        actor: USER,
        trigger: null,
        task: "t",
        visibility: { kind: "all" },
        idempotency_window: 600_000,
        idempotency_key_window: 86_400_000,
        now: now(),
        confirmation: null,
      });
    const q = async (sql: string, params: unknown[] = []): Promise<Any[]> =>
      (await store.read((tx) => tx.query(sql, params as never))).rows as Any[];
    await createTenant(store, ctx());
    await run(
      store,
      createSlotEvents({ compiled: compiledOf(schema) as never, changes: CHANGES as never }),
    );
    const entries: LogEntry[] = [];
    /** The operations that wrote, in order, and each one's source. */
    const wrote: { op: number; source: string; seq: number }[] = [];

    /** A request the store refused: the reference refuses it too, and not for what is not built. */
    const refusedByBoth = (e: WriteError, x: LogEntry) => {
      expect({
        said: `${e.code} ${String(e.detail.reason)}: ${e.message}`,
        built: e.detail.reason !== "not_implemented",
        reference: evaluateLog(schema, [...entries, x]).steps.at(-1)?.refused,
      }).toMatchObject({ built: true, reference: true });
      count(`refused: ${String(e.detail.reason)}`);
    };

    /**
     * A write or a revoke sent from version `ver` (an operation, 0 on the first), and the same given
     * to the reference with the version's currency as the write recorded it.
     */
    const send = async (o: {
      set?: Record<string, string>;
      ver: number;
      from?: string | undefined;
      to?: string | undefined;
      /** Whether `ver` is the version now: given on a step, which may be refused, by both sides. */
      current?: boolean;
    }) => {
      const source = `s_${String(++ids).padStart(16, "0")}`;
      const first = o.ver === 0;
      const valid = isState && o.from !== undefined;
      const sent = (): Promise<Any> =>
        store.write((tx) =>
          writeInTx(tx, {
            actor: USER as never,
            task: "t",
            now: now(),
            windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
            visibility: { kind: "all" },
            params: {
              sv: 1,
              idempotency_key: `w-${++ids}`,
              ops: [
                {
                  intent: o.set === undefined ? "revoke" : first ? "insert" : "update",
                  table: isState ? "entities" : "rows",
                  ...(first
                    ? {}
                    : { ...(isState ? { entity: id } : { row: id }), ver: `v${o.ver}.0` }),
                  ...(valid ? { valid_from: o.from, valid_to: o.to ?? "open" } : {}),
                  ...(first ? {} : { acknowledge: ["overwrite"] }),
                  ...(o.set !== undefined
                    ? {
                        set: Object.fromEntries(
                          Object.entries(o.set).map(([f, v]) => [f === "f2" ? "b" : "c", v]),
                        ),
                      }
                    : {}),
                },
              ],
            },
            reads: readBufferOf(store),
            newId: (kind) =>
              kind === "row"
                ? ROW
                : kind === "entity"
                  ? ENTITY
                  : kind === "item"
                    ? `pi_${String(++ids).padStart(16, "0")}`
                    : source,
          }),
        );
      const entry = (
        op: number,
        event: number,
        evidence: number,
        seenCurrent: boolean,
      ): LogEntry => {
        const cited = [`S${evidence}`];
        const to =
          o.to === undefined
            ? { mode: "open" }
            : o.to === "next_change"
              ? { mode: "next_change" }
              : { mode: "given", value: o.to };
        return {
          kind: o.set === undefined ? "revoke" : "write",
          op,
          event,
          ...(first ? {} : { seen: o.ver, acknowledge: ["overwrite"] }),
          ...(seenCurrent ? { seenCurrent: true } : {}),
          ...(valid
            ? { valid: { from: { mode: "given", value: o.from }, to }, validSources: cited }
            : {}),
          ...(o.set !== undefined
            ? {
                fields: Object.fromEntries(
                  Object.entries(o.set).map(([f, value]) => [f, { value, sources: cited }]),
                ),
              }
            : {}),
        } as unknown as LogEntry;
      };
      let r: Any;
      try {
        r = await sent();
      } catch (e) {
        expectNoGuard(e);
        if (!(e instanceof WriteError) || o.current === undefined) throw e;
        // A write on days the entity has no value, without a required field: the request is invalid,
        // a check the reference evaluator does not model (delete-log-check.fixture.ts).
        if (
          e.code === "validation_failed" &&
          isState &&
          schema.required.some((f) => o.set !== undefined && !(f in o.set))
        ) {
          count("refused: the required field not given where there is no value");
          return undefined;
        }
        const tail = Number((await q("SELECT max(seq) AS s FROM log_events"))[0].s);
        refusedByBoth(e, entry(tail + 2, tail + 3, tail + 1, o.current));
        return undefined;
      }
      const op = Number(r.seq);
      const evs = await q("SELECT seq, type FROM log_events WHERE op = $1 OR seq = $1", [op]);
      const at = (type: string) => Number(evs.find((x) => x.type === type)?.seq ?? op);
      const target = JSON.parse(
        (await q("SELECT body FROM log_content WHERE seq = $1 AND path = 'ops/0/target'", [op]))[0]
          ?.body ?? "{}",
      ) as { ver?: { op?: number; current?: true } };
      const evidence = at("source.recorded");
      entries.push(entry(op, at("write.base"), evidence, target.ver?.current === true));
      wrote.push({ op, source, seq: evidence });
      return op;
    };

    /** The store, the log replayed from empty, and the reference. */
    const agree = async (where: string) => {
      const ref = evaluateLog(schema, entries).final;
      // Items a write closed (`item.superseded`: it overwrote what they were on, having read them):
      // a rule on items the reference evaluator does not model; their entries are taken as closed.
      const byWrite = new Set(
        (
          await q(
            `SELECT x.seq, x.path, x.body FROM log_events s
             JOIN log_events h ON h.seq = s.op AND h.type NOT LIKE 'deletion.%'
             JOIN log_content t ON t.seq = s.seq AND t.path = 'target'
             JOIN log_content i ON i.path = 'target' AND i.body::jsonb ->> 'item' = t.body::jsonb ->> 'item'
             JOIN log_events e ON e.seq = i.seq AND e.type IN ('item.created', 'item.merged', 'item.refreshed')
             JOIN log_content x ON x.seq = i.seq AND (x.path = 'target' OR x.path LIKE 'candidates/%')
             WHERE s.type = 'item.superseded' AND x.body IS NOT NULL`,
          )
        ).flatMap((x) => {
          const b = JSON.parse(x.body) as { event?: number; origin_event?: number };
          return [b.event, b.origin_event].filter((n): n is number => n !== undefined);
        }),
      );
      const open = ref.items.filter(
        (x) => (x as { closed?: true }).closed !== true && !byWrite.has(Number(x.event)),
      );
      const wanted = {
        view: readable({
          exists: ref.exists,
          gaps: ref.gaps,
          fields:
            ref.exists || isState
              ? Object.fromEntries(["f2", "f3"].map((f) => [f, (ref.fields as Any)[f] ?? []]))
              : {},
        }),
        items: ref.items
          .filter((x) => x.status === "applied" || x.status === "corroborated")
          .flatMap((x) =>
            (isState ? x.valid : [{ from: null, to: null }]).map(
              (v) => `${x.event}/${x.target}/${x.k} ${x.status} ${v.from}..${v.to}`,
            ),
          )
          .sort(),
        candidates: [
          ...new Set(
            open.filter((x) => x.status === "candidate").map((x) => `${x.event}/${x.target}`),
          ),
        ].sort(),
        awaiting: [
          ...new Set(open.filter((x) => x.status === "awaiting").map((x) => Number(x.event))),
        ].sort((x, y) => x - y),
      };
      const read = (s: ReusableStore) =>
        s.store.read(async (tx) => ({
          view: readable(await fromCells(tx, isState, ["f2", "f3"])),
          items: await storedItems(tx, id),
          ...(await itemsHeld(tx, id)),
        }));
      expect({ where, ...(await read(main)) }).toEqual({ where, ...wanted });
      await scratch.reset();
      const r = await reconcileLog({ live: store, scratch: scratch.store });
      expect({ where, mismatches: r.mismatches }).toEqual({ where, mismatches: [] });
      await expectAsGiven(store, where);
      return ref;
    };

    // The history, none of it refused.
    const made = async (o: Parameters<typeof send>[0]) => (await send(o)) as number;
    const D = (n: number) => (isState ? (DAY[Math.min(n, DAY.length - 1)] as string) : undefined);
    const a = await made({
      set: p.note || both ? { f2: "v0", f3: "n0" } : { f2: "v0" },
      ver: 0,
      from: isState ? "2026-10-01" : undefined,
      to: both ? "2026-12-20" : undefined,
    });
    let victim: number;
    if (p.shape === "held") {
      const b = await made({ set: { f2: "v1" }, ver: a, from: D(p.d), to: "next_change" });
      await made({
        set: { f3: "n1" },
        ver: p.more ? a : b,
        from: D(p.d + (p.note ? 0 : 1)),
        to: "next_change",
      });
      victim = a;
    } else if (p.shape === "several") {
      await made({ set: { f2: "v1" }, ver: a, from: D(p.d) });
      const c: number[] = [];
      for (const v of p.more ? ["c1", "c2", "c3"] : ["c1", "c2"])
        c.push(await made({ set: { f2: v }, ver: a, from: D(p.d) }));
      victim = c[p.victim % c.length] as number;
    } else if (p.shape === "opens") {
      const b = await made({ set: { f2: "v1" }, ver: a, from: D(p.d + 2), to: D(p.d + 4) });
      await made({ set: { f2: "c1" }, ver: a, from: "2026-09-01", to: "2026-12-01" });
      if (p.more) await made({ set: { f2: "c2" }, ver: a, from: D(p.d + 2), to: D(p.d + 3) });
      victim = b;
    } else {
      // A write starting later; one over days before it; then a candidate against that one, having
      // seen the first two: its end is the later write's start.
      const b = await made({ set: { f2: "v1" }, ver: a, from: D(p.d + 4) });
      await made({ set: { f2: "v2" }, ver: b, from: D(p.d), to: D(p.d + 2) });
      await made({ set: { f2: "c1" }, ver: b, from: D(p.d), to: "next_change" });
      if (p.more) await made({ set: { f2: "c2" }, ver: b, from: D(p.d), to: "next_change" });
      victim = b;
    }
    if (p.victim > 5) victim = (wrote[p.victim % wrote.length] as { op: number }).op;
    await agree("before the deletion");

    // The deletion.
    const dir = mkdtempSync(join(tmpdir(), "saveslot-regiven-prop-anchor-"));
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    try {
      const w = wrote.find((x) => x.op === victim) as { source: string; seq: number };
      const { binding } = await previewDeletion(store, { sources: [w.source] });
      const d: Any = await confirmDeletion(store, anchor, ctx(), { binding, handle: "dc_1" });
      const del = d.deletion.id as string;
      entries.push({ kind: "deletion", op: d.seq, id: del, sources: [`S${w.seq}`] } as LogEntry);
      if (p.end === "executed") {
        await executeDeletion(store, anchor, { tenant: TENANT as never, id: del, now: now() });
        const op = (
          await q("SELECT max(seq) AS s FROM log_events WHERE type = 'deletion.executed'")
        )[0].s;
        entries.push({ kind: "execute", op: Number(op), id: del } as LogEntry);
      } else if (p.end === "cancelled") {
        const r: Any = await cancelDeletion(store, anchor, ctx(), {
          id: del,
          request: { content: JSON.stringify({ id: del, decision: "cancel" }) },
        });
        entries.push({ kind: "cancel", op: Number(r.item_ver.split(".")[1]), id: del } as LogEntry);
      }
      let ref = await agree(`the deletion, ${p.end}`);
      const regiven =
        (
          await q(
            `SELECT 1 FROM log_events e JOIN log_content c ON c.seq = e.seq
             WHERE e.type = 'item.refreshed' AND c.path LIKE 'candidates/%' LIMIT 1`,
          )
        ).length > 0;

      // The deletion opening an item on the row.
      const opened =
        (
          await q(
            `SELECT e.type FROM log_events e JOIN log_events h ON h.seq = e.op
             WHERE e.type IN ('item.created', 'item.merged') AND h.type LIKE 'deletion.%'`,
          )
        ).length > 0;

      // The steps after it.
      const version = async () =>
        Number(
          (
            await q(
              `SELECT GREATEST(max(rec_from), max(rec_to)) AS v
               FROM ${isState ? "t_t2_v1__ver" : "t_t1_v1__ver"} WHERE row_id = $1`,
              [id],
            )
          )[0].v,
        );
      let previous = await version();
      let judged = 0;
      for (const [k, s] of p.steps.entries()) {
        if (!ref.exists) break;
        const where = `step ${k}, ${JSON.stringify(s)}`;
        const at = await version();
        if (s.t === "write" || s.t === "stale") {
          const ver = s.t === "write" ? at : previous;
          const took = await send({
            set: { [s.f]: `w${s.v}` },
            ver,
            from: D(s.d),
            to: both ? "next_change" : undefined,
            current: ver === at,
          });
          if (took !== undefined) count(`${s.t} taken`);
        } else if (s.t === "revoke") {
          if ((await send({ ver: at, current: true })) !== undefined) count("revoke taken");
        } else {
          const item = (
            await q(
              "SELECT id, type, version_op AS v FROM pending_items WHERE state = 'open' ORDER BY id LIMIT 1",
            )
          )[0];
          if (item === undefined) continue;
          const awaiting = item.type === "awaiting_confirmation";
          const how = awaiting ? (s.pick % 2 === 0 ? "confirm" : "reject") : s.how;
          // The item's candidates by index, as its events last gave them.
          const last = new Map<number, Any>();
          for (const e of await q(
            `SELECT e.seq, c.path, c.body, t.body AS target FROM log_events e
             JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
             LEFT JOIN log_content c ON c.seq = e.seq AND c.path LIKE 'candidates/%'
             WHERE e.type IN ('item.created', 'item.merged', 'item.refreshed')
               AND t.body::jsonb ->> 'item' = $1 ORDER BY e.seq`,
            [item.id],
          )) {
            if (e.path !== null && e.body !== null)
              last.set(Number(e.path.split("/")[1]), JSON.parse(e.body));
            for (const n of JSON.parse(e.target).dropped_candidates ?? []) last.delete(n);
          }
          const live = [...last].sort(([x], [y]) => x - y);
          const [index, chosen] = (live[s.pick % live.length] ?? []) as [number, Any];
          const made = JSON.parse(
            (
              await q(
                `SELECT t.body FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
                 WHERE e.type = 'item.created' AND t.body::jsonb ->> 'item' = $1`,
                [item.id],
              )
            )[0].body,
          ) as { unit: string[]; origin_event: number };
          const entry = (op: number, event: number) =>
            (awaiting
              ? { kind: how, op, event, target: made.origin_event }
              : {
                  kind: "resolve",
                  op,
                  event,
                  decision: how,
                  candidates: live.map(([, c]) => c.event),
                  unit: made.unit[0],
                  ...(how === "take_candidate" ? { take: chosen.event } : {}),
                }) as unknown as LogEntry;
          const tail = Number((await q("SELECT max(seq) AS s FROM log_events"))[0].s);
          try {
            const r: Any = await resolve$(store, ctx(), {
              id: item.id,
              item_ver: `iv_${item.id.slice(3)}.${Number(item.v)}.0`,
              decision: how,
              ...(how === "take_candidate" ? { candidate: index } : {}),
            } as never);
            const op = Number(r.item_ver.split(".")[1]);
            const base = (
              await q("SELECT seq FROM log_events WHERE op = $1 AND type = 'write.base'", [op])
            )[0]?.seq;
            entries.push(entry(op, Number(base ?? op + 1)));
            count(`${how} taken`);
          } catch (e) {
            expectNoGuard(e);
            if (!(e instanceof WriteError)) throw e;
            refusedByBoth(e, entry(tail + 1, tail + 2));
          }
        }
        previous = at;
        ref = await agree(where);
        judged++;
      }
      if ((regiven || opened || both) && judged > 0) count(`${p.shape}, ${p.end}`);
      if (opened && judged > 0) count(`an item opened, ${p.end}`);
      if (p.end !== "pending") await replaysAsLive(store, scratch, spare, { exportedAt: now() });
      count("samples");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("the store, its log replayed from empty and the reference agree after every step", async () => {
    try {
      await fc.assert(
        fc.asyncProperty(sample(isState, both), (p) => check(p)),
        {
          numRuns: RUNS,
          // Reports the counterexample found so far, rather than time out while shrinking it.
          interruptAfterTimeLimit: 480_000,
          markInterruptAsFailure: true,
          ...(SEED !== undefined ? { seed: SEED } : {}),
          ...(process.env["PROP_PATH"]
            ? { path: process.env["PROP_PATH"], endOnFailure: true }
            : {}),
        },
      );
    } finally {
      if (process.env["REGIVEN_STATS"])
        appendFileSync(process.env["REGIVEN_STATS"], `${name} ${SEED} ${JSON.stringify(seen)}\n`);
    }
    // The generator still makes each shape, but `opens`: the default samples have none of it, and
    // what holds it is "an item the deletion itself opened" in write-regiven-candidates.test.ts.
    const seed = { at: 20261224, used: SEED };
    if (enoughSamples({ check: "the shapes the generator makes", needs: 20, runs: RUNS, seed }))
      for (const shape of both ? ["held"] : isState ? ["several", "end"] : ["several"]) {
        const made = Object.entries(seen).filter(([k]) => k.startsWith(`${shape}, `));
        expect({ shape, made: made.reduce((sum, [, n]) => sum + n, 0) > 1 }).toEqual({
          shape,
          made: true,
        });
      }
    // Held up by later writes alone, the deletion carried out: a count of all could be without one.
    if (both && enoughSamples({ check: "a row held up after it", needs: 20, runs: RUNS, seed }))
      expect(seen["held, executed"] ?? 0).toBeGreaterThan(0);
  });
});
