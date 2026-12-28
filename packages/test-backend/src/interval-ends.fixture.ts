// The check that every block keeping a stretch of days names what its ends come from
// (09-event-format §3.5): a deletion of the write that stated a day finds, by `deps`, every block
// that repeats the day. A block that leaves a source out keeps the day after the deletion is carried
// out, in the log and in exports.
//
// Each operation the kernel appends while a test runs is checked (`watch`): from each end of each
// stretch, following `deps`, a contribution is reached whose own op stated that day. Where none is,
// or a block of a kind not in `KINDS` keeps a stretch, the test fails (interval-ends-setup.fixture.ts).
//
// Not checked: a log a test puts into storage itself; an end whose source can no longer be read,
// the block cleared before this check first read the log; the range of a premise declared on a row of
// a state table by an op that writes nothing. Not seen: a day two writes stated, the
// block naming only one of them (`delete-days-left.prop.test.ts` in store-pglite is for that).

import type { ReadTx, TenantStore, Tx } from "@fluxvita/saveslot-kernel";

// biome-ignore lint/suspicious/noExplicitAny: blocks read as JSON
type Any = any;

interface Event {
  readonly op: number;
  readonly type: string;
  /** By path; `undefined` for a block that was cleared when first read. */
  readonly blocks: Map<string, Any>;
}

/** The blocks that may keep a stretch of days another contribution gives (09-event-format §3.5). */
export const KINDS = [
  "span/*/*",
  "ack/*",
  "backfill/*/*/*",
  "ops/*/premise_valid/*",
  "candidates/*",
  "current/*",
  "previous/*",
  "impact/*",
  "proposed/*",
  "scope_valid",
  "results/*/fields/*/*",
  "results/*/existence",
  "restated/*",
] as const;
export type Kind = (typeof KINDS)[number];
const PATTERNS = KINDS.map((k) => [k, new RegExp(`^${k.replaceAll("*", "[^/]+")}$`)] as const);
export const kindOf = (path: string): Kind | undefined =>
  PATTERNS.find(([, re]) => re.test(path))?.[0];

/** An end of a block that no contribution it names stated. */
export interface UnnamedEnd {
  readonly seq: number;
  readonly type: string;
  readonly path: string;
  readonly end: string;
  /** Why, where it is not that no source stated the day. */
  readonly unlisted?: true;
  readonly body: Any;
}

/** An item as `deps` point to it: `[event, field or "existence", k]`. */
type Item = readonly [event: number, target: string, k: number];
const itemOf = (d: Any): Item =>
  d.existence !== undefined ? [d.event, "existence", d.existence] : [d.event, d.field, d.k];
const endsOf = (v: Any): string[] =>
  [v?.from, v?.to, v?.at].filter((x): x is string => typeof x === "string");

/** The day a moment falls on in a time zone. */
const dayIn = (zone: string, moment: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone, dateStyle: "short" }).format(new Date(moment));

/** Each stretch in a body, with the `deps` nearest around it. A value is never looked into. */
function* stretches(body: Any, deps: readonly Any[]): Generator<readonly [Any, readonly Any[]]> {
  if (body === null || typeof body !== "object") return;
  if (Array.isArray(body)) {
    for (const x of body) yield* stretches(x, deps);
    return;
  }
  const own = Array.isArray(body.deps) ? body.deps : deps;
  for (const [k, x] of Object.entries(body)) {
    if (k === "valid" || k === "seen_valid" || k === "during") yield [x, own];
    else if (k === "spans" || k === "gaps") for (const y of x as Any[]) yield [y, own];
    else if (k === "at") yield [{ at: x }, own];
    else if (k !== "deps" && k !== "value") yield* stretches(x, own);
  }
}

/** A log as read: its events, and for each item the blocks of deletions that restated it. */
export class ReadLog {
  readonly events = new Map<number, Event>();
  readonly #restated = new Map<string, { readonly seq: number; readonly body: Any }[]>();

  add(seq: number, op: number, type: string): void {
    this.events.set(seq, { op, type, blocks: new Map() });
  }

  set(seq: number, path: string, body: Any): void {
    this.events.get(seq)?.blocks.set(path, body);
    if (body === undefined || kindOf(path) !== "restated/*") return;
    const key = itemOf(body).join("/");
    this.#restated.set(key, [...(this.#restated.get(key) ?? []), { seq, body }]);
  }

  /** Whether `end` is the day or the moment of operation `op`: what an interval from `now` starts at. */
  #isNow(op: number, end: string): boolean | undefined {
    const ctx = this.events.get(op)?.blocks.get("ctx");
    return ctx === undefined ? undefined : ctx.today === end || ctx.now === end;
  }

  /** The time zones the versions of the log's slots up to event `seq` have. */
  #zones(seq: number): string[] {
    const zones = [...this.events].flatMap(([q, e]) =>
      q <= seq ? [e.blocks.get("compiled")?.timezone] : [],
    );
    return [...new Set(zones.filter((z): z is string => typeof z === "string"))];
  }

  /**
   * Whether the op that wrote the item stated `end`; `undefined` where that cannot be read, a block
   * of it cleared. An item of no event of the log, or of one that writes no row, states nothing.
   */
  #stated([event, target, k]: Item, end: string): boolean | undefined {
    const e = this.events.get(event);
    if (e?.blocks.has("target") !== true) return false;
    const base = e.blocks.get("target");
    if (base === undefined) return undefined;
    const path = `ops/${base.op_index ?? 0}/valid`;
    const head = this.events.get(e.op)?.blocks;
    if (head?.has(path) !== true) return false;
    const v = head.get(path);
    if (v === undefined) return undefined;
    if (v.from?.value === end || v.to?.value === end) return true;
    // `now`: the day of the operation, no one's words.
    const own = e.blocks.get(`span/${target}/${k}`);
    if (v.from?.mode !== "now" || (own?.valid ?? own?.seen_valid)?.from !== end) return false;
    return this.#isNow(e.op, end);
  }

  /** Whether `field` is the time field of `table`, an event table, by the versions up to event `seq`. */
  #isTimeField(table: string | undefined, field: string, seq: number): boolean {
    return [...this.events].some(
      ([q, e]) =>
        q <= seq &&
        (e.blocks.get("compiled")?.tables ?? []).some(
          (t: Any) => t.id === table && t.time?.type === "event" && t.time.field === field,
        ),
    );
  }

  /** Whether a time field's value `x` is `end`, which may be in the granularity of another table. */
  #says(x: Any, end: string, seq: number): boolean {
    const text = String(x?.instant ?? x);
    if (text === end) return true;
    return (
      /^\d{4}-\d{2}-\d{2}T/.test(text) &&
      (Date.parse(text) === Date.parse(end) ||
        this.#zones(seq).some((zone) => dayIn(zone, text) === end))
    );
  }

  /** Whether following `deps` from `items` reaches a contribution whose own op stated `end`. */
  #reaches(
    items: readonly Item[],
    end: string,
    upTo: number,
    seen: Set<string>,
  ): boolean | undefined {
    let out: boolean | undefined = false;
    const take = (r: boolean | undefined) => {
      if (r === undefined && out === false) out = undefined;
      return r === true;
    };
    for (const item of items) {
      const key = item.join("/");
      if (seen.has(key)) continue;
      seen.add(key);
      if (take(this.#stated(item, end))) return true;
      const [event, target, k] = item;
      const blocks = this.events.get(event)?.blocks;
      const path = `span/${target}/${k}`;
      const given = [
        ...(blocks?.has(path) === true ? [blocks.get(path)] : []),
        ...(this.#restated.get(key) ?? []).filter((x) => x.seq <= upTo).map((x) => x.body),
      ];
      for (const g of given) {
        if (g === undefined) take(undefined);
        else if (
          endsOf(g.valid ?? g.seen_valid).includes(end) &&
          take(this.#reaches((g.deps ?? []).map(itemOf), end, upTo, seen))
        )
          return true;
      }
      // A time field of an event table, which a premise's range may be taken from.
      if (
        this.#isTimeField(blocks?.get("target")?.table, target, event) &&
        this.#says(blocks?.get(`fields/${target}/${k}`)?.value, end, upTo)
      )
        return true;
    }
    return out;
  }

  /** The item whose own interval block `path` of event `seq` gives, stated by its own op. */
  #own(seq: number, path: string, body: Any): Item | undefined {
    const [kind, target, k] = path.split("/");
    if (kind === "span") return [seq, target as string, Number(k)];
    return kind === "restated" ? itemOf(body) : undefined;
  }

  /**
   * Whether the range of a premise is this op's own words (09-event-format §5.7
   * `ops/<i>/premise_valid/<j>`): `undefined` for a declaration on a row of a state table by an op
   * that writes nothing, whose interval the head does not keep, so that there is nothing to compare.
   */
  #ownPremise(seq: number, path: string, body: Any, end: string): boolean | undefined {
    const m = /^(ops\/\d+)\/premise_valid\/(\d+)$/.exec(path);
    const blocks = this.events.get(seq)?.blocks;
    if (m === null || blocks === undefined) return false;
    const op = m[1] as string;
    if (blocks.get(`${op}/premises/${m[2]}`)?.range === "given") return true;
    if (blocks.has(`${op}/valid`)) {
      const v = blocks.get(`${op}/valid`);
      if (v === undefined) return undefined;
      if (v.from?.value === end || v.to?.value === end) return true;
      return v.from?.mode === "now" && this.#isNow(seq, end);
    }
    // On an event table: a time field this op writes, which `at` gives in the target's granularity.
    if (blocks.get(`${op}/target`)?.entity !== undefined) return undefined;
    if (body.deps !== undefined) return false;
    const table = blocks.get(`${op}/target`)?.table;
    return [...blocks].some(
      ([p, x]) =>
        p.startsWith(`${op}/set/`) &&
        this.#isTimeField(table, p.slice(`${op}/set/`.length), seq) &&
        this.#says(x, end, seq),
    );
  }

  /** The ends in the events of operations `ops` that nothing their block names stated. */
  unnamed(ops: ReadonlySet<number>): UnnamedEnd[] {
    const out: UnnamedEnd[] = [];
    for (const [seq, e] of this.events) {
      if (!ops.has(e.op)) continue;
      for (const [path, body] of e.blocks) {
        // Source data: the request in the caller's own words, whatever its keys.
        if (e.type === "source.recorded") continue;
        const kind = kindOf(path);
        for (const [v, deps] of stretches(body, [])) {
          for (const end of endsOf(v)) {
            const at = { seq, type: e.type, path, end, body };
            if (kind === undefined) {
              out.push({ ...at, unlisted: true });
              continue;
            }
            const own = this.#own(seq, path, body);
            if (own !== undefined && this.#stated(own, end) !== false) continue;
            if (this.#ownPremise(seq, path, body, end) !== false) continue;
            if (this.#reaches(deps.map(itemOf), end, seq, new Set()) === false) out.push(at);
          }
        }
      }
    }
    return out;
  }
}

/** Reads into `log` what storage has after event `after`. */
export async function readInto(tx: ReadTx, log: ReadLog, after = 0): Promise<void> {
  const events = await tx.query<{ seq: unknown; op: unknown; type: string }>(
    "SELECT seq, op, type FROM log_events WHERE seq > $1 ORDER BY seq",
    [after],
  );
  for (const x of events.rows) log.add(Number(x.seq), Number(x.op), x.type);
  const blocks = await tx.query<{ seq: unknown; path: string; body: string | null }>(
    "SELECT seq, path, body FROM log_content WHERE seq > $1",
    [after],
  );
  for (const x of blocks.rows)
    log.set(Number(x.seq), x.path, x.body === null ? undefined : JSON.parse(x.body));
}

const GONE: ReadonlySet<unknown> = new Set([
  "store_closed",
  "ownership_lost",
  "worker_failed",
  "connection_lost",
  "tenant_sealed",
]);

/** What the running test's stores were found to leave unnamed, and the checks still running. */
export interface Findings {
  readonly found: UnnamedEnd[];
  readonly running: Set<Promise<void>>;
}

/**
 * Checks each operation appended to `store` from now on into `to`. Told by the store's own notice
 * of a commit, it starts one read, so the write's caller goes on when it did. The checks of a store
 * run one after another, as they share the log read; a write asked for while one is queued or
 * running waits for it, so that each check reads the state its write left, as it did when a
 * tenant's reads and writes took turns on one connection: a read-only connection beside the
 * store's own would otherwise let the next write commit first, and a block it clears would not be
 * checked. A reusable store's `reset` is such a write. The log read is kept from one check to the next while storage is the same and still
 * has the event it ends at; a test that puts another log in its place has it read again from the
 * start. The event's hash does not tell that alone: it is of the headers, and a test that puts its
 * log and its clock back writes the same headers over other content. Emptying the table gives it a
 * new file, on either backend.
 */
export function watch(store: TenantStore, to: Findings): void {
  const read = store.read.bind(store);
  const write = store.write.bind(store);
  // The last check queued, settled either way; `queued` while one has not ended.
  let last: Promise<void> = Promise.resolve();
  let queued = 0;
  let log = new ReadLog();
  let end: { readonly seq: number; readonly hash: string; readonly file: string } | undefined;
  const check = (ops: ReadonlySet<number>) =>
    read(async (tx) => {
      const at = async (seq: number | undefined) =>
        (
          await tx.query<{ seq: unknown; hash: string; file: string }>(
            `SELECT seq, COALESCE(header_hash_text, encode(header_hash, 'hex')) AS hash,
                    pg_relation_filenode('log_events')::text AS file
             FROM log_events WHERE $1::bigint IS NULL OR seq = $1 ORDER BY seq DESC LIMIT 1`,
            [seq ?? null],
          )
        ).rows[0];
      if (end !== undefined) {
        const kept = await at(end.seq);
        if (kept?.hash !== end.hash || kept.file !== end.file) {
          log = new ReadLog();
          end = undefined;
        }
      }
      await readInto(tx, log, end?.seq ?? 0);
      const now = await at(undefined);
      end = now === undefined ? undefined : { ...now, seq: Number(now.seq) };
      to.found.push(...log.unnamed(ops));
    });
  store.listen?.((heads) => {
    const ops = new Set(heads.map((h) => h.seq));
    queued += 1;
    const p = last
      .then(() => check(ops))
      .catch((e: { code?: unknown }) => {
        // The store closed or taken over before the read ran: that operation is not checked.
        if (!GONE.has(e.code)) throw e;
      })
      .finally(() => {
        queued -= 1;
      });
    last = p.catch(() => {});
    to.running.add(p);
    // Reported at the test's end; not as an unhandled rejection before it.
    p.catch(() => {});
  });
  // With no check to wait for, the write is asked for at once, in the order its caller asked it.
  Object.assign(store, {
    write: <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
      queued === 0 ? write(fn) : last.then(() => write(fn)),
  });
}
