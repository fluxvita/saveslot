// The conformance kit of the linked provider's interface (02-architecture «The HTTP interface in detail»,
// interface version 1): checks a provider at any base URL, as saveslot will call it, and says what
// does not hold. A provider is set up for it with a scenario: a tenant and a caller, a target it
// resolves for them and one it does not have, a channel it has and one it does not.
//
// Each case is a call saveslot makes, with what its answer must be: its shape by the interface's
// JSON Schema (schemas.ts), then what a schema cannot say (a resolution held to the rules saveslot
// compiles one by, resolution.ts; a row's values by the types of the fields it resolved to; no more
// rows than asked for, none outside the range asked for, a cut answer said to be cut). It needs
// nothing but `fetch`: no test runner, no saveslot.

import { resolutionProblems } from "./resolution.ts";
import {
  LINKED_PROVIDER_CALLS,
  LINKED_PROVIDER_INTERFACE_VERSION,
  LINKED_PROVIDER_SCHEMAS,
} from "./schemas.ts";
import { validate } from "./validate.ts";

export interface ConformanceScenario {
  readonly tenant: string;
  readonly caller: {
    readonly principal: string;
    readonly kind: "user" | "connection";
    readonly all_slots: boolean;
  };
  /** The slot a table is added to, as `resolve` is told it; `"conformance"` when not given. */
  readonly slot?: string;
  /**
   * A target the provider resolves for this tenant and caller, with at least two rows in `range`
   * (so that a read of one row is cut, and says so).
   */
  readonly target: string;
  /** A target the provider does not have. */
  readonly missingTarget: string;
  /** The business time range to read `target` in: RFC 3339 moments, `from` included, `to` not. */
  readonly range: { readonly from: string; readonly to: string };
  /** A channel of the account, and one it does not have. */
  readonly channel: string;
  readonly missingChannel: string;
}

export interface ConformanceOptions {
  /** The provider's address, as saveslot is configured with it. */
  readonly url: string;
  /** The key shared with it. */
  readonly key: string;
  readonly scenario: ConformanceScenario;
  readonly fetch?: typeof fetch;
}

/** A case, and what of it does not hold: none when the provider passes it. */
export interface ConformanceCase {
  readonly name: string;
  readonly problems: readonly string[];
}

type R = Record<string, unknown>;
const isObj = (v: unknown): v is R => typeof v === "object" && v !== null && !Array.isArray(v);

const INTEGER = /^-?(0|[1-9]\d*)$/;
const DECIMAL = /^-?(0|[1-9]\d*)(\.(\d+))?$/;
const DATE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/**
 * 04-contract-types §1.3 `ZonedDateTime` as given in a read: the wall-clock time with seconds, the
 * milliseconds only when not 0, the offset as `±HH:MM` (UTC as `+00:00`, never `Z`), and the zone's
 * name in brackets. The kernel does not rewrite a provider's value into this form.
 */
const ZONED =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.(?!000)\d{3})?[+-]([01]\d|2[0-3]):[0-5]\d\[[A-Za-z0-9_+\-/]+\]$/;
/** An `integer`'s bounds: a signed 64-bit integer (04-contract-types §1.4). */
const INTEGER_MIN = -(2n ** 63n);
const INTEGER_MAX = 2n ** 63n - 1n;

/** Whether `YYYY-MM-DD` is a day of the calendar (no 31 February). */
export function isCalendarDate(s: string): boolean {
  const m = DATE.exec(s);
  if (m === null) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

/** What does not hold of a value, by its field as resolved (04-contract-types §1.4). */
export function valueProblems(f: R, v: unknown, at: string): string[] {
  if (v === null) return [];
  const scaled = (s: string) => {
    const m = DECIMAL.exec(s);
    if (m === null) return false;
    const scale = typeof f["scale"] === "number" ? f["scale"] : undefined;
    return scale === undefined || (m[3] ?? "").length <= scale;
  };
  const ok = (() => {
    switch (f["type"]) {
      case "text":
        return typeof v === "string";
      case "integer":
        return (
          typeof v === "string" &&
          INTEGER.test(v) &&
          BigInt(v) >= INTEGER_MIN &&
          BigInt(v) <= INTEGER_MAX
        );
      case "decimal":
        return typeof v === "string" && scaled(v);
      case "boolean":
        return typeof v === "boolean";
      case "enum":
        return typeof v === "string" && Array.isArray(f["values"]) && f["values"].includes(v);
      case "date":
        return typeof v === "string" && isCalendarDate(v);
      case "zoned_datetime": {
        const m = typeof v === "string" ? ZONED.exec(v) : null;
        return m !== null && isCalendarDate(m[1] as string);
      }
      case "quantity":
        return (
          isObj(v) &&
          typeof v["value"] === "string" &&
          scaled(v["value"]) &&
          v["unit"] === f["unit"]
        );
      default:
        return false;
    }
  })();
  return ok ? [] : [`${at}: not a ${String(f["type"])} as the contract writes one`];
}

/** The instant a zoned_datetime or RFC 3339 moment is at (its zone name dropped). */
const instant = (s: string): number => Date.parse(s.replace(/\[[^\]]*\]$/, ""));

/**
 * Whether a `date` is in a range of RFC 3339 moments (02 «Calls and shapes», `read`): on or after the date
 * of `from` and before the date of `to`, each read in its own offset. The provider does not know the
 * slot's time zone; the kernel turned the slot's days into these moments.
 */
export function dateInRange(date: string, range: { from: string; to?: string }): boolean {
  const dayOf = (m: string) => m.slice(0, 10);
  return date >= dayOf(range.from) && (range.to === undefined || date < dayOf(range.to));
}

const slotOf = (s: ConformanceScenario): string => s.slot ?? "conformance";

/** The key with its last character changed: as long as it, and not it. */
const otherLast = (k: string): string => k.slice(0, -1) + (k.endsWith("x") ? "y" : "x");

/** The calls with a body of their shape, as the key case sends them. */
const KEYED_BODIES = (
  s: ConformanceScenario,
): readonly [string, "GET" | "POST", R | undefined][] => [
  ["capabilities", "GET", undefined],
  ["resolve", "POST", { tenant: s.tenant, target: s.target, caller: s.caller, slot: slotOf(s) }],
  [
    "read",
    "POST",
    {
      tenant: s.tenant,
      target: s.target,
      structure_version: "1",
      caller: s.caller,
      fields: ["x"],
      limits: { rows: 1, bytes: 1024 },
    },
  ],
  [
    "catalog",
    "POST",
    { tenant: s.tenant, caller: s.caller, targets: [{ target: s.target, structure_version: "1" }] },
  ],
  ["channels", "POST", { tenant: s.tenant, caller: s.caller }],
  ["channel_tables", "POST", { tenant: s.tenant, channel: s.channel, caller: s.caller }],
];

/** Checks the provider at `o.url`: every case, in order, with its problems. */
export async function checkLinkedProvider(o: ConformanceOptions): Promise<ConformanceCase[]> {
  const f = o.fetch ?? fetch;
  const base = o.url.replace(/\/+$/, "");
  const s = o.scenario;
  const cases: ConformanceCase[] = [];

  /** One request; its status and its JSON body, if it has one. */
  async function send(
    path: string,
    init: { method: "GET" | "POST"; body?: unknown; key?: string | null },
  ): Promise<{ status: number; body: unknown }> {
    const key = init.key === undefined ? o.key : init.key;
    const res = await f(`${base}/${path}`, {
      method: init.method,
      headers: {
        ...(key !== null ? { authorization: `Bearer ${key}` } : {}),
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(5_000),
    });
    const text = await res.text();
    let body: unknown;
    try {
      body = text === "" ? undefined : JSON.parse(text);
    } catch {
      body = undefined;
    }
    return { status: res.status, body };
  }

  /** A call as saveslot makes it, its request checked too; its answer checked by its schema. */
  async function call(
    name: (typeof LINKED_PROVIDER_CALLS)[number],
    request: R,
    problems: string[],
  ): Promise<R | undefined> {
    const schemas = LINKED_PROVIDER_SCHEMAS[name];
    const own = validate(schemas.request, request);
    if (own.length > 0) throw new Error(`the kit's own ${name} request: ${own.join("; ")}`);
    const { status, body } = await send(name, { method: "POST", body: request });
    if (status !== 200) {
      problems.push(`${name}: HTTP ${status}, not 200`);
      return undefined;
    }
    const shape = validate(schemas.answer, body);
    problems.push(...shape.map((p) => `${name} answer ${p}`));
    return shape.length === 0 ? (body as R) : undefined;
  }

  async function run(name: string, body: (problems: string[]) => Promise<void>): Promise<void> {
    const problems: string[] = [];
    try {
      await body(problems);
    } catch (e) {
      problems.push(`not answered: ${e instanceof Error ? e.message : String(e)}`);
    }
    cases.push({ name, problems });
  }

  await run("capabilities: interface version 1 and its five calls", async (p) => {
    const { status, body } = await send("capabilities", { method: "GET" });
    if (status !== 200) return void p.push(`HTTP ${status}, not 200`);
    p.push(...validate(LINKED_PROVIDER_SCHEMAS.capabilities.answer, body));
    if (!isObj(body)) return;
    const versions = Array.isArray(body["interface_versions"]) ? body["interface_versions"] : [];
    if (!versions.includes(LINKED_PROVIDER_INTERFACE_VERSION))
      p.push(`interface_versions does not list ${LINKED_PROVIDER_INTERFACE_VERSION}`);
    const calls = Array.isArray(body["calls"]) ? body["calls"] : [];
    for (const c of LINKED_PROVIDER_CALLS)
      if (!calls.includes(c)) p.push(`calls does not list ${c}`);
  });

  await run(
    "the key: every call without it, or with another (longer, as long, shorter), is refused (401 or 403)",
    async (p) => {
      for (const [path, method, body] of KEYED_BODIES(s))
        for (const [what, key] of [
          ["no key", null],
          ["the key and more", `${o.key}-not-it`],
          ["a key of the same length, its last character changed", otherLast(o.key)],
          ["the key without its last character", o.key.slice(0, -1)],
        ] as const) {
          const { status } = await send(path, {
            method,
            key,
            ...(body !== undefined ? { body } : {}),
          });
          if (status !== 401 && status !== 403) p.push(`${path}, ${what}: HTTP ${status}`);
        }
    },
  );

  await run("a call it does not know: 404 or 501", async (p) => {
    const { status } = await send("conformance_no_such_call", { method: "POST", body: {} });
    if (status !== 404 && status !== 501) p.push(`HTTP ${status}`);
  });

  let resolution: R | undefined;
  await run("resolve: the target, to a resolution SaveSlot can compile", async (p) => {
    const a = await call(
      "resolve",
      { tenant: s.tenant, target: s.target, caller: s.caller, slot: slotOf(s) },
      p,
    );
    if (a === undefined) return;
    if (a["outcome"] !== "resolved") return void p.push(`outcome ${String(a["outcome"])}`);
    resolution = a["resolution"] as R;
    p.push(...resolutionProblems(resolution));
  });

  await run("resolve: a target it does not have, not_found", async (p) => {
    const a = await call(
      "resolve",
      { tenant: s.tenant, target: s.missingTarget, caller: s.caller },
      p,
    );
    if (a !== undefined && a["outcome"] !== "not_found")
      p.push(`outcome ${String(a["outcome"])}, not not_found`);
  });

  await run(
    "read: rows in the version resolved, its fields' types, the range and the limit",
    async (p) => {
      if (resolution === undefined) return void p.push("not checked: the target did not resolve");
      const fields = (resolution["fields"] as R[]).map((x) => String(x["name"]));
      const byName = new Map((resolution["fields"] as R[]).map((x) => [String(x["name"]), x]));
      const time = resolution["time"] as R;
      /** The rows of the read of 1000: all there are in the range, unless it says it was cut. */
      let all: number | undefined;
      for (const limit of [1000, 1]) {
        const a = await call(
          "read",
          {
            tenant: s.tenant,
            target: s.target,
            structure_version: String(resolution["structure_version"]),
            caller: s.caller,
            ...(time["type"] === "event" ? { range: s.range } : {}),
            fields,
            limits: { rows: limit, bytes: 1 << 20 },
          },
          p,
        );
        if (a === undefined) return;
        if (a["outcome"] !== "rows")
          return void p.push(`outcome ${String(a["outcome"])}, not rows`);
        const rows = a["rows"] as R[];
        if (rows.length > limit) p.push(`${rows.length} rows, more than the ${limit} asked for`);
        if (limit === 1000) {
          if (rows.length < 2)
            p.push(`${rows.length} rows in the scenario's range, not two or more`);
          if (a["truncated"] === undefined) all = rows.length;
        } else if (all !== undefined && all > rows.length && a["truncated"] !== "rows")
          p.push(
            `${rows.length} of ${all} rows given for a limit of ${limit}, and not truncated: "rows"`,
          );
        for (const [i, row] of rows.entries()) {
          for (const [k, v] of Object.entries(row)) {
            const fd = byName.get(k);
            if (fd === undefined) p.push(`/rows/${i}/${k}: not a field asked for`);
            else p.push(...valueProblems(fd, v, `/rows/${i}/${k}`));
          }
          for (const f of fields)
            if (!Object.hasOwn(row, f))
              p.push(`/rows/${i}: no ${f} (a field no longer had is null)`);
          const t = time["type"] === "event" ? byName.get(String(time["field"])) : undefined;
          const at = row[String(time["field"])];
          if (t !== undefined && (at === null || at === undefined))
            p.push(`/rows/${i}: no time, so not inside the range asked for`);
          else if (t?.["type"] === "zoned_datetime" && typeof at === "string") {
            const x = instant(at);
            if (!(x >= instant(s.range.from) && x < instant(s.range.to)))
              p.push(`/rows/${i}: its time ${at} is outside the range asked for`);
          } else if (t?.["type"] === "date" && typeof at === "string" && !dateInRange(at, s.range))
            p.push(`/rows/${i}: its date ${at} is outside the range asked for`);
        }
      }
      // One field asked for: the rows have it and no other; a small `bytes`: the answer within it
      // and the margin 02 allows (64 KiB). With few rows a provider ignoring `bytes` still passes.
      const one = String(time["type"] === "event" ? time["field"] : fields[0]);
      const sub = await call(
        "read",
        {
          tenant: s.tenant,
          target: s.target,
          structure_version: String(resolution["structure_version"]),
          caller: s.caller,
          ...(time["type"] === "event" ? { range: s.range } : {}),
          fields: [one],
          limits: { rows: 1000, bytes: 1024 },
        },
        p,
      );
      if (sub === undefined || sub["outcome"] !== "rows") return;
      for (const [i, row] of (sub["rows"] as R[]).entries()) {
        for (const k of Object.keys(row))
          if (k !== one) p.push(`/rows/${i}/${k}: given though only ${one} was asked for`);
        if (!Object.hasOwn(row, one)) p.push(`/rows/${i}: no ${one}, though it was asked for`);
      }
      const given = (sub["rows"] as R[]).length;
      if (all !== undefined && given < all && sub["truncated"] === undefined)
        p.push(`${given} of ${all} rows given within 1024 bytes, and not said to be truncated`);
      const size = new TextEncoder().encode(JSON.stringify(sub)).length;
      if (size > 1024 + 65_536)
        p.push(`an answer of ${size} bytes, over the 1024 asked for and its margin`);
    },
  );

  await run("read: a structure version it does not serve, structure_unavailable", async (p) => {
    if (resolution === undefined) return void p.push("not checked: the target did not resolve");
    const a = await call(
      "read",
      {
        tenant: s.tenant,
        target: s.target,
        structure_version: `${String(resolution["structure_version"])}-conformance-not-served`,
        caller: s.caller,
        ...((resolution["time"] as R)["type"] === "event" ? { range: s.range } : {}),
        fields: [String((resolution["fields"] as R[])[0]?.["name"])],
        limits: { rows: 1, bytes: 1 << 20 },
      },
      p,
    );
    if (a === undefined) return;
    if (a["outcome"] !== "structure_unavailable")
      return void p.push(`outcome ${String(a["outcome"])}, not structure_unavailable`);
    if (a["current_version"] !== resolution["structure_version"])
      p.push("current_version is not the version the target resolves to");
  });

  await run("read: a target it does not have, target_not_found", async (p) => {
    const a = await call(
      "read",
      {
        tenant: s.tenant,
        target: s.missingTarget,
        structure_version: String(resolution?.["structure_version"] ?? "1"),
        caller: s.caller,
        range: s.range,
        fields: [String((resolution?.["fields"] as R[] | undefined)?.[0]?.["name"] ?? "x")],
        limits: { rows: 1, bytes: 1 << 20 },
      },
      p,
    );
    if (a !== undefined && a["outcome"] !== "target_not_found")
      p.push(`outcome ${String(a["outcome"])}, not target_not_found`);
  });

  await run("channels: the account's, the scenario's among them", async (p) => {
    const a = await call("channels", { tenant: s.tenant, caller: s.caller }, p);
    if (a === undefined) return;
    const list = a["channels"] as R[];
    if (!list.some((c) => c["channel"] === s.channel)) p.push(`${s.channel} is not listed`);
    for (const [i, c] of list.entries())
      if (c["connected"] !== true && c["connect_at"] === undefined)
        p.push(`/channels/${i}: not connected, and no connect_at`);
  });

  await run("channel_tables: the channel's tables, each one SaveSlot can compile", async (p) => {
    const a = await call(
      "channel_tables",
      { tenant: s.tenant, channel: s.channel, caller: s.caller },
      p,
    );
    if (a === undefined) return;
    if (a["outcome"] !== "tables") return void p.push(`outcome ${String(a["outcome"])}`);
    for (const [i, t] of (a["tables"] as R[]).entries())
      p.push(...resolutionProblems(t, `/tables/${i}`, ["table", "target"]));
  });

  await run(
    "catalog: one entry a target asked, its facts, a target it does not have unavailable",
    async (p) => {
      if (resolution === undefined) return void p.push("not checked: the target did not resolve");
      const targets = [
        { target: s.target, structure_version: String(resolution["structure_version"]) },
        { target: s.missingTarget, structure_version: "1" },
      ];
      const a = await call("catalog", { tenant: s.tenant, caller: s.caller, targets }, p);
      if (a === undefined) return;
      const entries = a["entries"] as R[];
      for (const t of targets) {
        const mine = entries.filter((e) => e["target"] === t.target);
        if (mine.length !== 1) p.push(`${mine.length} entries for ${t.target}, not one`);
      }
      if (entries.length !== targets.length)
        p.push(`${entries.length} entries for ${targets.length} targets asked`);
      const missing = entries.find((e) => e["target"] === s.missingTarget);
      if (missing !== undefined && missing["unavailable"] !== true)
        p.push("a target it does not have is not unavailable");
      const known = entries.find((e) => e["target"] === s.target);
      if (known !== undefined && known["unavailable"] !== true) {
        const e = known["earliest"];
        const l = known["latest"];
        if (typeof e === "string" && typeof l === "string" && instant(e) > instant(l))
          p.push("earliest is after latest");
      }
    },
  );

  await run("channel_tables: a channel it does not have, not_found", async (p) => {
    const a = await call(
      "channel_tables",
      { tenant: s.tenant, channel: s.missingChannel, caller: s.caller },
      p,
    );
    if (a !== undefined && a["outcome"] !== "not_found")
      p.push(`outcome ${String(a["outcome"])}, not not_found`);
  });

  return cases;
}
