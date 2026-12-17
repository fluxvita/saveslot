// A provider of linked tables over the internal HTTP interface (docs/zh-CN/spec/02-architecture.md
// §4 «The provider of linked tables»): the kernel's `LinkedProvider` port, for a provider the deployment
// configures by its address and the key both sides share.
//
// - Every request carries the key (`Authorization: Bearer`), and is bounded in time (5 s at first,
//   08-open-questions «Numeric values and details of the interfaces»): no answer in that time, a connection refused, a 5xx or a
//   429 is unreachable, with the provider's `Retry-After` (1 s to 1 h) or 30 s. A key refused (401,
//   403) is the deployment's misconfiguration: an internal error, named in the service log.
// - Capabilities: asked once per provider in this process (`GET /capabilities`) and kept 10 minutes;
//   a call the provider says it does not know (404, 501) makes it ask again at once, at most once
//   until they expire, and the call is unsupported only if it is still not listed. Not reached, the
//   capabilities are not kept. The answer is outside content: the interface versions and call names
//   this process knows are taken, anything else ignored, never passed on or logged.
// - Every answer is outside content, read by its shape only: what does not fit is the provider's
//   defect (an internal error); a reason or a filter's description it gives is cut at 512 code
//   points and said to be cut.

import {
  LINKED_PROVIDER_CALLS,
  LINKED_PROVIDER_INTERFACE_VERSION,
  type LinkedProviderCall,
} from "@fluxvita/saveslot-contract/linked-provider";
import {
  type LinkedCaller,
  type LinkedCatalogEntry,
  type LinkedChannel,
  type LinkedChannelTable,
  type LinkedFiltered,
  type LinkedProvider,
  type LinkedReadAnswer,
  type LinkedResolution,
  LinkedResolutionMalformed,
  type LinkedResolveAnswer,
  type LinkedRow,
  linkedResolutionProblem,
  PROVIDER_REASON_MAX,
} from "@fluxvita/saveslot-kernel";

/** The interface versions this process speaks. */
const INTERFACE_VERSIONS: ReadonlySet<number> = new Set([LINKED_PROVIDER_INTERFACE_VERSION]);
/** The calls this process may make, by their path. */
const CALLS = LINKED_PROVIDER_CALLS;
type Call = LinkedProviderCall;
const KNOWN_CALLS: ReadonlySet<string> = new Set(CALLS);

/** How long a call is waited for, at first. */
export const LINKED_CALL_MS = 5_000;
/** How long a provider's capabilities are kept. */
export const LINKED_CAPABILITIES_MS = 600_000;
/** The wait before trying again when the provider gives none. */
const DEFAULT_RETRY_AFTER = 30;
/** The largest answer of a call other than a read, in bytes. */
const MAX_ANSWER_BYTES = 1 << 20;

const FIELD_TYPES: ReadonlySet<string> = new Set([
  "text",
  "integer",
  "decimal",
  "boolean",
  "enum",
  "date",
  "zoned_datetime",
  "quantity",
]);

export interface HttpLinkedProviderOptions {
  /** The provider's base address (`https://…`, no trailing slash needed). */
  readonly url: string;
  /** The key both sides share. */
  readonly key: string;
  /** Tests only. */
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly callMs?: number;
}

/** `s` cut at `PROVIDER_REASON_MAX` code points, and whether it was. */
function clip(s: string): { readonly text: string; readonly truncated: boolean } {
  const cps = Array.from(s);
  return cps.length <= PROVIDER_REASON_MAX
    ? { text: s, truncated: false }
    : { text: cps.slice(0, PROVIDER_REASON_MAX).join(""), truncated: true };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const bad = (): never => {
  throw new LinkedResolutionMalformed("answer_shape");
};
const str = (v: unknown): string => (typeof v === "string" ? v : bad());
const optStr = (v: unknown): string | undefined => (v === undefined ? undefined : str(v));
/**
 * A name the provider is given back as it is (a channel, a table, a target, where to connect): not
 * cut, as a cut one would name something else; longer than 512 code points or empty, the
 * provider's defect (02 «Calls and shapes»).
 */
const ident = (v: unknown): string => {
  const s = str(v);
  return s !== "" && Array.from(s).length <= PROVIDER_REASON_MAX ? s : bad();
};

function resolutionOf(v: unknown): LinkedResolution {
  if (!isObj(v) || !Array.isArray(v["fields"]) || !isObj(v["time"])) return bad();
  const fields = v["fields"].map((f) => {
    if (!isObj(f) || typeof f["type"] !== "string" || !FIELD_TYPES.has(f["type"])) return bad();
    const values = f["values"];
    const scale = f["scale"];
    const aliases = f["aliases"];
    return {
      name: str(f["name"]),
      type: f["type"] as LinkedResolution["fields"][number]["type"],
      description: str(f["description"]),
      ...(aliases !== undefined
        ? { aliases: Array.isArray(aliases) ? aliases.map(str) : bad() }
        : {}),
      ...(values !== undefined ? { values: Array.isArray(values) ? values.map(str) : bad() } : {}),
      ...(f["unit"] !== undefined ? { unit: str(f["unit"]) } : {}),
      ...(scale !== undefined
        ? { scale: typeof scale === "number" && Number.isInteger(scale) ? scale : bad() }
        : {}),
    };
  });
  const t = v["time"];
  const time =
    t["type"] === "none"
      ? ({ type: "none" } as const)
      : t["type"] === "event"
        ? ({ type: "event", field: str(t["field"]) } as const)
        : bad();
  const window = v["default_window_hours"];
  return {
    fields,
    time,
    structure_version: str(v["structure_version"]),
    ...(window !== undefined
      ? { default_window_hours: typeof window === "number" ? window : bad() }
      : {}),
  };
}

/** A read answer cut at the rows or bytes asked for: said, or not said. */
function truncatedOf(v: unknown): { readonly truncated?: "rows" | "bytes" } {
  if (v === undefined) return {};
  return v === "rows" || v === "bytes" ? { truncated: v } : bad();
}

function filteredOf(v: unknown): LinkedFiltered[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return bad();
  return v.map((x) => {
    if (!isObj(x)) return bad();
    const from = x["from"] === undefined ? undefined : moment(x["from"]);
    const to = x["to"] === undefined ? undefined : moment(x["to"]);
    const reason = clip(str(x["reason"]));
    const fields = x["fields"];
    if (fields !== undefined && (!Array.isArray(fields) || fields.length === 0)) return bad();
    return {
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
      ...(fields !== undefined ? { fields: (fields as unknown[]).map(str) } : {}),
      reason: reason.text,
      ...(reason.truncated ? { reason_truncated: true } : {}),
    };
  });
}

function channelOf(v: unknown): LinkedChannel {
  if (!isObj(v) || typeof v["connected"] !== "boolean" || !Array.isArray(v["tables"])) return bad();
  const lastSync = v["last_sync"] === undefined ? undefined : moment(v["last_sync"]);
  const connectAt = v["connect_at"] === undefined ? undefined : ident(v["connect_at"]);
  const failing = v["failing"];
  return {
    channel: ident(v["channel"]),
    name: clip(str(v["name"])).text,
    connected: v["connected"],
    ...(lastSync !== undefined ? { last_sync: lastSync } : {}),
    ...(failing !== undefined ? { failing: typeof failing === "boolean" ? failing : bad() } : {}),
    ...(connectAt !== undefined ? { connect_at: connectAt } : {}),
    tables: v["tables"].map(ident),
  };
}

/** An RFC 3339 moment, or the provider's defect. */
const moment = (v: unknown): string => {
  const s = str(v);
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(s) &&
    Number.isFinite(Date.parse(s))
    ? s
    : bad();
};

/** One entry of a catalog answer: facts by their shapes, or unavailable. */
function catalogEntryOf(v: unknown): LinkedCatalogEntry {
  if (!isObj(v)) return bad();
  const target = ident(v["target"]);
  if (v["unavailable"] !== undefined) {
    if (v["unavailable"] !== true || Object.keys(v).length !== 2) return bad();
    return { target, unavailable: true };
  }
  const rows = v["rows"];
  if (rows !== undefined && !(typeof rows === "number" && Number.isSafeInteger(rows) && rows >= 0))
    return bad();
  return {
    target,
    ...(rows !== undefined ? { rows } : {}),
    ...(v["earliest"] !== undefined ? { earliest: moment(v["earliest"]) } : {}),
    ...(v["latest"] !== undefined ? { latest: moment(v["latest"]) } : {}),
  };
}

function channelTableOf(v: unknown): LinkedChannelTable {
  if (!isObj(v)) return bad();
  const resolution = resolutionOf(v);
  // Held to what a resolution is held to (no fields, a window not a whole positive number of
  // hours, …): a table that could not be added is the provider's defect, not one to offer.
  if (linkedResolutionProblem(resolution) !== undefined) return bad();
  return { ...resolution, table: ident(v["table"]), target: ident(v["target"]) };
}

/** The wait the provider asks for, in seconds, within 1 s and 1 h; 30 s when it gives none. */
function retryAfterOf(h: string | null): number {
  const n = h === null ? Number.NaN : Number(h);
  return Number.isFinite(n) && n > 0
    ? Math.min(Math.max(Math.round(n), 1), 3600)
    : DEFAULT_RETRY_AFTER;
}

/**
 * The body as text, read as it arrives and stopped once past `maxBytes` (undefined then: the
 * provider's defect), so that a provider cannot make the server hold more than that for one call.
 */
async function readAtMost(
  res: Response,
  maxBytes: number,
): Promise<string | undefined | "unreachable"> {
  const reader = res.body?.getReader();
  if (reader === undefined) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return undefined;
      }
      parts.push(value);
    }
  } catch {
    return "unreachable";
  }
  return Buffer.concat(parts).toString("utf8");
}

/** The provider's capabilities: the calls it supports, not reached, or the key refused. */
type Capabilities =
  | { readonly calls: ReadonlySet<Call> }
  | { readonly retry_after: number }
  | { readonly key_refused: true };

type Answer =
  | { readonly kind: "ok"; readonly body: Record<string, unknown> }
  | { readonly kind: "unknown_call" }
  | { readonly kind: "key_refused" }
  | { readonly kind: "unreachable"; readonly retry_after: number };

/** The `LinkedProvider` port over the provider's internal HTTP interface. */
export class HttpLinkedProvider implements LinkedProvider {
  readonly #o: HttpLinkedProviderOptions;
  readonly #base: string;
  #caps:
    | { readonly calls: ReadonlySet<Call>; readonly until: number; reasked: boolean }
    | undefined;
  /** The capabilities being asked, shared by the calls that need them meanwhile. */
  #asking: Promise<Capabilities> | undefined;

  constructor(o: HttpLinkedProviderOptions) {
    this.#o = o;
    this.#base = o.url.replace(/\/+$/, "");
  }

  #now(): number {
    return this.#o.now?.() ?? Date.now();
  }

  /** One request: its JSON body, a call the provider does not know, or not reached. */
  async #request(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    maxBytes = MAX_ANSWER_BYTES,
  ): Promise<Answer> {
    const f = this.#o.fetch ?? fetch;
    let res: Response;
    try {
      res = await f(`${this.#base}/${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.#o.key}`,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        // A redirect is not followed: only 200 is an answer, a 3xx one not of the interface's
        // shape, and the body and key are never sent on to another address.
        redirect: "manual",
        signal: AbortSignal.timeout(this.#o.callMs ?? LINKED_CALL_MS),
      });
    } catch {
      return { kind: "unreachable", retry_after: DEFAULT_RETRY_AFTER };
    }
    // The key refused: the deployment's configuration, said as the port's answer (02 «The credential between the services»).
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel();
      return { kind: "key_refused" };
    }
    if (res.status === 404 || res.status === 501) {
      await res.body?.cancel();
      return { kind: "unknown_call" };
    }
    if (res.status === 429 || res.status >= 500) {
      await res.body?.cancel();
      return { kind: "unreachable", retry_after: retryAfterOf(res.headers.get("retry-after")) };
    }
    if (res.status !== 200) {
      await res.body?.cancel();
      return bad();
    }
    const text = await readAtMost(res, maxBytes);
    if (text === "unreachable") return { kind: "unreachable", retry_after: DEFAULT_RETRY_AFTER };
    if (text === undefined) return bad();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return bad();
    }
    return isObj(parsed) ? { kind: "ok", body: parsed } : bad();
  }

  /**
   * The calls the provider supports, asked when not kept or `again`; calls that need them while
   * they are being asked wait for that one request.
   */
  #capabilities(again: boolean): Promise<Capabilities> {
    const kept = this.#caps;
    if (!again && kept !== undefined && this.#now() < kept.until)
      return Promise.resolve({ calls: kept.calls });
    if (this.#asking === undefined)
      this.#asking = this.#ask(again).finally(() => {
        this.#asking = undefined;
      });
    return this.#asking;
  }

  async #ask(again: boolean): Promise<Capabilities> {
    const a = await this.#request("GET", "capabilities");
    if (a.kind === "unreachable") return { retry_after: a.retry_after };
    if (a.kind === "key_refused") return { key_refused: true };
    if (a.kind === "unknown_call") return bad();
    const versions = Array.isArray(a.body["interface_versions"])
      ? a.body["interface_versions"]
      : [];
    const speaks = versions.some((v) => typeof v === "number" && INTERFACE_VERSIONS.has(v));
    const calls = new Set<Call>(
      speaks && Array.isArray(a.body["calls"])
        ? (a.body["calls"].filter((c) => typeof c === "string" && KNOWN_CALLS.has(c)) as Call[])
        : [],
    );
    this.#caps = { calls, until: this.#now() + LINKED_CAPABILITIES_MS, reasked: again };
    return { calls };
  }

  /**
   * A call, if the provider supports it: its body, or `unsupported` / `unreachable` as the port's
   * answers. A call it says it does not know asks for its capabilities again, at most once until
   * they expire, and is made again if they now list it.
   */
  async #call(
    call: Call,
    body: unknown,
    maxBytes?: number,
  ): Promise<
    | { readonly outcome: "body"; readonly body: Record<string, unknown> }
    | { readonly outcome: "unsupported" }
    | { readonly outcome: "unreachable"; readonly retry_after: number }
    | { readonly outcome: "key_refused" }
  > {
    let caps = await this.#capabilities(false);
    if ("retry_after" in caps) return { outcome: "unreachable", retry_after: caps.retry_after };
    if ("key_refused" in caps) return { outcome: "key_refused" };
    if (!caps.calls.has(call)) return { outcome: "unsupported" };
    for (;;) {
      const a = await this.#request("POST", call, body, maxBytes);
      if (a.kind === "ok") return { outcome: "body", body: a.body };
      if (a.kind === "unreachable") return { outcome: "unreachable", retry_after: a.retry_after };
      if (a.kind === "key_refused") return { outcome: "key_refused" };
      // Not known after all: its capabilities asked again at once, once until they expire.
      if (this.#caps?.reasked === true) return { outcome: "unsupported" };
      caps = await this.#capabilities(true);
      if ("retry_after" in caps) return { outcome: "unreachable", retry_after: caps.retry_after };
      if ("key_refused" in caps) return { outcome: "key_refused" };
      if (!caps.calls.has(call)) return { outcome: "unsupported" };
    }
  }

  async #resolve(input: {
    readonly tenant: string;
    readonly target: string;
    readonly caller: LinkedCaller;
    readonly slot?: string;
  }): Promise<LinkedResolveAnswer> {
    const r = await this.#call("resolve", {
      tenant: input.tenant,
      target: input.target,
      caller: callerOut(input.caller),
      ...(input.slot !== undefined ? { slot: input.slot } : {}),
    });
    if (r.outcome !== "body") return r;
    const b = r.body;
    switch (b["outcome"]) {
      case "resolved":
        return { outcome: "resolved", resolution: resolutionOf(b["resolution"]) };
      case "not_found":
        return { outcome: "not_found" };
      case "refused":
        // Cut by the kernel's resolution as any provider's reason is.
        return { outcome: "refused", reason: str(b["reason"]) };
      default:
        return bad();
    }
  }

  async #read(input: Parameters<LinkedProvider["read"]>[0]): Promise<LinkedReadAnswer> {
    const r = await this.#call(
      "read",
      {
        tenant: input.tenant,
        target: input.target,
        structure_version: input.structure_version,
        caller: callerOut(input.caller),
        ...(input.range !== undefined ? { range: input.range } : {}),
        fields: input.fields,
        limits: input.limits,
      },
      input.limits.bytes + (64 << 10),
    );
    if (r.outcome !== "body") return r;
    const b = r.body;
    switch (b["outcome"]) {
      case "rows": {
        const rows = b["rows"];
        if (!Array.isArray(rows) || rows.length > input.limits.rows) return bad();
        return {
          outcome: "rows",
          rows: rows.map((x) => (isObj(x) ? (x as LinkedRow) : bad())),
          filtered: filteredOf(b["filtered"]),
          ...truncatedOf(b["truncated"]),
        };
      }
      case "structure_unavailable":
        return { outcome: "structure_unavailable", current_version: str(b["current_version"]) };
      case "target_not_found":
        return { outcome: "target_not_found" };
      default:
        return bad();
    }
  }

  async #catalog(input: Parameters<LinkedProvider["catalog"]>[0]) {
    const r = await this.#call("catalog", {
      tenant: input.tenant,
      caller: callerOut(input.caller),
      targets: input.targets.map((t) => ({
        target: t.target,
        structure_version: t.structure_version,
      })),
    });
    if (r.outcome !== "body") return r;
    const list = r.body["entries"];
    if (r.body["outcome"] !== "catalog" || !Array.isArray(list)) return bad();
    return { outcome: "catalog" as const, entries: list.map(catalogEntryOf) };
  }

  async #channels(input: Parameters<LinkedProvider["channels"]>[0]) {
    const r = await this.#call("channels", {
      tenant: input.tenant,
      caller: callerOut(input.caller),
    });
    if (r.outcome !== "body") return r;
    const list = r.body["channels"];
    if (r.body["outcome"] !== "channels" || !Array.isArray(list)) return bad();
    return { outcome: "channels" as const, channels: list.map(channelOf) };
  }

  async #channelTables(input: Parameters<LinkedProvider["channelTables"]>[0]) {
    const r = await this.#call("channel_tables", {
      tenant: input.tenant,
      channel: input.channel,
      caller: callerOut(input.caller),
    });
    if (r.outcome !== "body") return r;
    const b = r.body;
    if (b["outcome"] === "not_found") return { outcome: "not_found" as const };
    if (b["outcome"] !== "tables" || !Array.isArray(b["tables"])) return bad();
    return { outcome: "tables" as const, tables: b["tables"].map(channelTableOf) };
  }

  // The port's calls: an answer not of the interface's shape is said as the port's answer, never
  // thrown (a provider's throw is its own defect, `provider_error`: kernel `resolveLinks`).
  resolve(input: Parameters<LinkedProvider["resolve"]>[0]): Promise<LinkedResolveAnswer> {
    return shaped(() => this.#resolve(input));
  }
  read(input: Parameters<LinkedProvider["read"]>[0]): Promise<LinkedReadAnswer> {
    return shaped(() => this.#read(input));
  }
  catalog(input: Parameters<LinkedProvider["catalog"]>[0]) {
    return shaped(() => this.#catalog(input));
  }
  channels(input: Parameters<LinkedProvider["channels"]>[0]) {
    return shaped(() => this.#channels(input));
  }
  channelTables(input: Parameters<LinkedProvider["channelTables"]>[0]) {
    return shaped(() => this.#channelTables(input));
  }
}

/** A call whose answer was read as not of the interface's shape: the `answer_shape` answer. */
async function shaped<A>(
  call: () => Promise<A>,
): Promise<A | { readonly outcome: "answer_shape" }> {
  try {
    return await call();
  } catch (e) {
    if (e instanceof LinkedResolutionMalformed && e.problem === "answer_shape")
      return { outcome: "answer_shape" };
    throw e;
  }
}

/** The caller as the interface writes it. */
const callerOut = (c: LinkedCaller) => ({
  principal: c.principal,
  kind: c.kind,
  all_slots: c.allSlots,
});
