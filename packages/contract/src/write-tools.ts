// The arguments of the write tools as the contract's `write` takes them (05-surfaces «Differences
// between MCP and the contract»; 06-cli «What it does not do»): `record_write`, `record_undo` and
// `record_upsert`. The MCP tools and the CLI's `saveslot record write | undo | upsert` both go
// through this, so the CLI takes exactly the tools' JSON arguments by construction.
//
// What a tool does not take is refused here (a top-level argument it does not list; inside, what
// MCP does not expose), as `ToolArgumentError`, which each surface reports as the contract's
// `invalid_argument` (`malformed` or `missing`, with the parameter as the tool names it). The rest
// is the operation's to check.

type Args = Readonly<Record<string, unknown>>;

/** The write tools. */
export type WriteToolName = "record_write" | "record_undo" | "record_upsert";

/**
 * The top-level parameters each write tool takes (05-surfaces «Tools and the operations they map
 * to», 9.1); `task` and `idempotency_key` go with the call, not in the operation's parameters.
 */
export const WRITE_TOOL_PARAMS: Readonly<Record<WriteToolName, readonly string[]>> = {
  record_write: ["sv", "evidence", "op_evidence", "ops", "premises", "idempotency_key", "task"],
  record_undo: [
    "table",
    "row",
    "entity",
    "entity_key",
    "undo",
    "include_later",
    "evidence",
    "idempotency_key",
    "task",
  ],
  record_upsert: ["table", "records", "sv", "evidence", "idempotency_key", "task"],
};

/** An argument a write tool does not take: the contract's `invalid_argument`. */
export class ToolArgumentError extends Error {
  override readonly name = "ToolArgumentError";
  readonly details: {
    readonly reason: "malformed" | "missing" | "mutually_exclusive";
    readonly param: string;
  };
  constructor(message: string, details: ToolArgumentError["details"]) {
    super(message);
    this.details = details;
  }
}

const invalid = (message: string, details: ToolArgumentError["details"]) =>
  new ToolArgumentError(message, details);

/** The arguments as the operation takes them, and how to name its parameters back (`paramOf`). */
export interface WriteToolCall {
  readonly params: Record<string, unknown>;
  /** A parameter the operation names (`ops/0/revert/undo`), as this tool's (`undo`). */
  readonly paramOf?: (path: string) => string;
}

/** What the write tools do not take in an evidence segment (05 §2), as the path within the list: its `level`. */
function notExposedIn(evidence: unknown): string | undefined {
  if (!Array.isArray(evidence)) return undefined;
  for (const [i, e] of evidence.entries()) {
    if (e !== null && typeof e === "object" && "level" in e) return `${i}/level`;
  }
  return undefined;
}

/**
 * A segment of kind `source_ref` in `evidence` or `op_evidence`, as its path: MCP does not take
 * it yet, while HTTP and the CLI do (07-scope-v1), so only the MCP tools refuse it.
 */
export function sourceRefIn(args: Args): string | undefined {
  for (const list of ["op_evidence", "evidence"] as const) {
    const xs = args[list];
    if (!Array.isArray(xs)) continue;
    for (const [i, e] of xs.entries()) {
      if (e !== null && typeof e === "object" && (e as { kind?: unknown }).kind === "source_ref")
        return `${list}/${i}/kind`;
    }
  }
  return undefined;
}

/**
 * The keys an evidence segment takes from the write tools, by its kind: the contract's (04-contract
 * §3), but `level`, which they do not expose (05 §2). A refusal of one names them (05 §7).
 */
export const SEGMENT_KEYS: Readonly<Record<string, readonly string[]>> = {
  user_message: ["kind", "text", "stated_at"],
  agent_note: ["kind", "text", "stated_at"],
  tool_result: ["kind", "text", "stated_at"],
  file_ref: ["kind", "name", "mime", "size", "sha256", "origin", "excerpt", "stated_at"],
};

/** `evidence` with a segment's `level`: refused (05 §2), at the top. */
export const refuseLevel = (args: Args): string | undefined => {
  const at = notExposedIn(args["evidence"]);
  return at !== undefined ? `evidence/${at}` : undefined;
};

/**
 * An op's `acknowledge` as the tools take it (05 §2): exactly `["discard_unseen"]`; `overwrite` is
 * not exposed, alone or with it.
 */
const exposedAcknowledge = (v: unknown): boolean =>
  Array.isArray(v) && v.length === 1 && v[0] === "discard_unseen";

/**
 * What record_write does not take in an op: `acknowledge` other than `["discard_unseen"]` (05 §2),
 * `revert` (record_undo's), `premises` and `evidence` (each at the top, `evidence` of an op's own
 * as `op_evidence`: 05 §2). In a segment at the top, its `level`. The rest goes to the operation,
 * which checks it.
 */
export function refuseInOps(list: "ops", withheld: readonly string[]) {
  return (args: Args): string | undefined => {
    const xs = Array.isArray(args[list]) ? (args[list] as unknown[]) : [];
    // An op given its own segments in op_evidence as well as in the op: `mutually_exclusive`
    // (writeOf, 05 §2), not a key the tool does not take.
    const named = new Set(
      (Array.isArray(args["op_evidence"]) ? (args["op_evidence"] as unknown[]) : []).map((e) =>
        e !== null && typeof e === "object" ? (e as { op?: unknown }).op : undefined,
      ),
    );
    for (const [i, x] of xs.entries()) {
      if (x === null || typeof x !== "object") continue;
      const k = withheld.find((w) => w in x && !(w === "evidence" && named.has(i)));
      if (k !== undefined) return `${list}/${i}/${k}`;
      if ("acknowledge" in x && !exposedAcknowledge((x as { acknowledge: unknown }).acknowledge))
        return `${list}/${i}/acknowledge`;
    }
    // An op's own segments at the top (`op_evidence`): as `evidence`'s.
    const own = notExposedIn(args["op_evidence"]);
    if (own !== undefined) return `op_evidence/${own}`;
    return refuseLevel(args);
  };
}

/**
 * What a record of record_upsert takes (05 §2 "An op by source key"); anything else is refused.
 * Its `acknowledge` only as `["discard_unseen"]`, valid there without `ver`.
 */
const RECORD_FIELDS: readonly string[] = ["key", "set", "intent", "evidence_refs", "acknowledge"];

/**
 * record_upsert's records take only their own fields: a record's `table`, `row`, `ver`, `entity`,
 * `revert`, `premises`, interval and the like would pass into the op by source key, where the
 * tool's `table` or the rules of a write by source key do not hold them.
 */
export function refuseInRecords(args: Args): string | undefined {
  const xs = Array.isArray(args["records"]) ? (args["records"] as unknown[]) : [];
  for (const [i, x] of xs.entries()) {
    if (x === null || typeof x !== "object" || Array.isArray(x)) continue;
    const k = Object.keys(x).find((f) => !RECORD_FIELDS.includes(f));
    if (k !== undefined) return `records/${i}/${k}`;
    if ("acknowledge" in x && !exposedAcknowledge((x as { acknowledge: unknown }).acknowledge))
      return `records/${i}/acknowledge`;
  }
  return refuseLevel(args);
}

/**
 * A stretch of business time from `valid_from` and `valid_to` (05 §2 "The interval parameter
 * `valid_during`"): `[from, to)`, open when `to` is not given; `to` alone is refused.
 */
export function during(
  from: unknown,
  to: unknown,
  at: string,
): readonly [unknown, unknown] | undefined {
  if (from === undefined && to === undefined) return undefined;
  if (from === undefined) {
    throw invalid("valid_to goes with valid_from", { reason: "missing", param: `${at}valid_from` });
  }
  return [from, to ?? null];
}

/** `valid_during` of the operation as the tool's `valid_from` / `valid_to`. */
export const duringBack =
  (prefix: string) =>
  (path: string): string | undefined => {
    if (path === `${prefix}valid_during` || path === `${prefix}valid_during/0`)
      return `${prefix}valid_from`;
    if (path === `${prefix}valid_during/1`) return `${prefix}valid_to`;
    return undefined;
  };

/**
 * A refusal of the operation as the tool names things (05 §7): its `param`, and each of its
 * `details[].path`, by `paramOf`. A `message` the operation wrote may name its own parameter: where
 * it does, that name is written as the tool's, and the rest of what it says stays.
 */
export function errorNamedBack<E extends Record<string, unknown>>(
  error: E,
  paramOf: ((path: string) => string) | undefined,
): E {
  if (paramOf === undefined) return error;
  const out: Record<string, unknown> = { ...error };
  const param = error["param"];
  if (typeof param === "string") {
    const named = paramOf(param);
    if (named !== param) {
      out["param"] = named;
      if (typeof error["message"] === "string")
        out["message"] = renamedIn(error["message"], param, named);
    }
  }
  const details = error["details"];
  if (Array.isArray(details)) {
    out["details"] = details.map((d: unknown) => {
      if (d === null || typeof d !== "object" || Array.isArray(d)) return d;
      const path = (d as Record<string, unknown>)["path"];
      return typeof path === "string" ? { ...d, path: paramOf(path) } : d;
    });
  }
  return out as E;
}

/** A text with each whole mention of a parameter's path (not part of a longer one) renamed. */
function renamedIn(text: string, from: string, to: string): string {
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`(?<![\\w/])${escaped}(?![\\w/])`, "g"), to);
}

/** A path's first segments replaced: `ops/0/x` → `x` with `from: "ops/0/"`, `to: ""`. */
export function under(path: string, from: string, to: string): string | undefined {
  if (path === from.replace(/\/$/, "")) return to.replace(/\/$/, "") || undefined;
  return path.startsWith(from) ? `${to}${path.slice(from.length)}` : undefined;
}

/**
 * record_write's arguments as `write` takes them: each premise, at the top with the index of its
 * op, into that op's `premises`; `{op, clear: true}` as the op's `premises: []`. Each segment of
 * `op_evidence`, at the top with the index of its op, into that op's own `evidence`, in order
 * (05 §2: nested in `ops` it would be an array of objects within one).
 */
export function writeOf(args: Args): WriteToolCall {
  // Without op_evidence: the arguments as sent, to the premises.
  if (args["op_evidence"] === undefined) return premisesOf(args);
  const { op_evidence, ...others } = args;
  const ownOf = op_evidence === undefined ? undefined : ownEvidenceOf(op_evidence, others["ops"]);
  const withOwn =
    ownOf === undefined || !Array.isArray(others["ops"])
      ? others
      : {
          ...others,
          ops: (others["ops"] as unknown[]).map((o, i) => {
            const own = ownOf.byOp.get(i);
            if (own === undefined || o === null || typeof o !== "object" || Array.isArray(o))
              return o;
            // An op's evidence nested in it as well: refused, not overwritten.
            if ("evidence" in o) {
              throw invalid("an op's own evidence is in op_evidence or in the op, not both", {
                reason: "mutually_exclusive",
                param: `ops/${i}/evidence`,
              });
            }
            return { ...o, evidence: own };
          }),
        };
  const call = premisesOf(withOwn);
  if (ownOf === undefined) return call;
  const inner = call.paramOf;
  return {
    params: call.params,
    paramOf: (p) => {
      const m = /^ops\/(\d+)\/evidence(?:\/(\d+)(\/.*)?)?$/.exec(p);
      // Only an op given its own in op_evidence: another op's evidence is named as sent.
      const top = m === null ? undefined : ownOf.from.get(Number(m[1]));
      if (m === null || top === undefined) return inner !== undefined ? inner(p) : p;
      const k = m[2] === undefined ? undefined : top[Number(m[2])];
      return k === undefined ? "op_evidence" : `op_evidence/${k}${m[3] ?? ""}`;
    },
  };
}

/** `op_evidence` by op: each op's segments, and where each came from at the top. */
function ownEvidenceOf(
  list: unknown,
  ops: unknown,
): { byOp: Map<number, Record<string, unknown>[]>; from: Map<number, number[]> } {
  if (!Array.isArray(list)) {
    throw invalid("op_evidence is a list", { reason: "malformed", param: "op_evidence" });
  }
  const count = Array.isArray(ops) ? ops.length : 0;
  const byOp = new Map<number, Record<string, unknown>[]>();
  const from = new Map<number, number[]>();
  for (const [k, x] of list.entries()) {
    if (x === null || typeof x !== "object" || Array.isArray(x)) {
      throw invalid("a segment is an object", { reason: "malformed", param: `op_evidence/${k}` });
    }
    const { op, ...segment } = x as Record<string, unknown>;
    if (typeof op !== "number" || !Number.isInteger(op) || op < 0 || op >= count) {
      throw invalid("op is the index of an op of this request", {
        reason: "malformed",
        param: `op_evidence/${k}/op`,
      });
    }
    byOp.set(op, [...(byOp.get(op) ?? []), segment]);
    from.set(op, [...(from.get(op) ?? []), k]);
  }
  return { byOp, from };
}

/** The premises of record_write's arguments, into their ops (`writeOf`). */
function premisesOf(args: Args): WriteToolCall {
  const { premises, ops, ...rest } = args;
  if (premises === undefined || !Array.isArray(ops)) return { params: args };
  if (!Array.isArray(premises)) {
    throw invalid("premises is a list", { reason: "malformed", param: "premises" });
  }
  const byOp = new Map<number, Record<string, unknown>[]>();
  const cleared = new Set<number>();
  /** Where each op's premise came from: its index at the top. */
  const from = new Map<number, number[]>();
  for (const [k, p] of premises.entries()) {
    if (p === null || typeof p !== "object" || Array.isArray(p)) {
      throw invalid("a premise is an object", { reason: "malformed", param: `premises/${k}` });
    }
    const { op, clear, valid_from, valid_to, ...premise } = p as Record<string, unknown>;
    // Its business time is `valid_from` / `valid_to` here (05 §2), not the contract's interval.
    if ("valid_during" in premise) {
      throw invalid("a premise's business time is valid_from and valid_to", {
        reason: "malformed",
        param: `premises/${k}/valid_during`,
      });
    }
    if (typeof op !== "number" || !Number.isInteger(op) || op < 0 || op >= ops.length) {
      throw invalid("op is the index of an op of this request", {
        reason: "malformed",
        param: `premises/${k}/op`,
      });
    }
    if (clear === true) {
      if (Object.keys(premise).length > 0 || valid_from !== undefined || valid_to !== undefined) {
        throw invalid("clear takes no premise with it", {
          reason: "mutually_exclusive",
          param: `premises/${k}/clear`,
        });
      }
      cleared.add(op);
      continue;
    }
    // Only `clear: true` (05 §2): a `clear: false` would read as a premise without one.
    if (clear !== undefined) {
      throw invalid("clear is true or not given", {
        reason: "malformed",
        param: `premises/${k}/clear`,
      });
    }
    const stretch = during(valid_from, valid_to, `premises/${k}/`);
    byOp.set(op, [
      ...(byOp.get(op) ?? []),
      { ...premise, ...(stretch !== undefined ? { valid_during: stretch } : {}) },
    ]);
    from.set(op, [...(from.get(op) ?? []), k]);
  }
  for (const op of cleared) {
    if (byOp.has(op)) {
      throw invalid("an op's premises are cleared or given, not both", {
        reason: "mutually_exclusive",
        param: `premises/${from.get(op)?.[0] ?? 0}`,
      });
    }
  }
  const withPremises = ops.map((o, i) => {
    if (o === null || typeof o !== "object" || Array.isArray(o)) return o;
    if (cleared.has(i)) return { ...o, premises: [] };
    const ps = byOp.get(i);
    return ps === undefined ? o : { ...o, premises: ps };
  });
  return {
    params: { ...rest, ops: withPremises },
    paramOf: (p) => {
      const m = /^ops\/(\d+)\/premises(?:\/(\d+)(\/.*)?)?$/.exec(p);
      if (m === null) return p;
      const top = from.get(Number(m[1]));
      if (m[2] === undefined || top === undefined) return "premises";
      const k = top[Number(m[2])];
      const tail = m[3] ?? "";
      const back = duringBack("")(tail.slice(1));
      return k === undefined
        ? "premises"
        : `premises/${k}${back !== undefined ? `/${back}` : tail}`;
    },
  };
}

/** record_undo's arguments as `write` takes them: one op with `revert` (05 §2 "The `revert` of `write`"). */
export function undoOf(args: Args): WriteToolCall {
  const { table, row, entity, entity_key, undo: given, include_later, ...rest } = args;
  // The write's number as the history tools take it, `#41` or `41`, or as a number.
  const n = typeof given === "string" ? /^\s*#?([1-9][0-9]{0,15})\s*$/.exec(given) : null;
  const undo = n !== null ? Number(n[1]) : given;
  const op = {
    ...(table !== undefined ? { table } : {}),
    ...(row !== undefined ? { row } : {}),
    ...(entity !== undefined ? { entity } : {}),
    ...(entity_key !== undefined ? { entity_key } : {}),
    revert: {
      ...(undo !== undefined ? { undo } : {}),
      ...(include_later !== undefined ? { include_later } : {}),
    },
  };
  if (undo === undefined) throw invalid("undo is required", { reason: "missing", param: "undo" });
  return {
    params: { ...rest, ops: [op] },
    paramOf: (p) =>
      p === "ops" || p === "ops/0"
        ? "undo"
        : (under(p, "ops/0/revert/", "") ??
          (p === "ops/0/revert" ? "undo" : (under(p, "ops/0/", "") ?? p))),
  };
}

/**
 * record_upsert's arguments as `write` takes them: an op by source key for each record (05 §2 "An
 * op by source key"), `key` as `external_key`, `intent` `update` unless given.
 */
export function upsertOf(args: Args): WriteToolCall {
  const { table, records, ...rest } = args;
  // Named as the tool takes them, not as the operation's `ops` (05 §2 "An op by source key").
  if (records === undefined)
    throw invalid("records is required", { reason: "missing", param: "records" });
  if (!Array.isArray(records)) {
    throw invalid("records is a list of records", { reason: "malformed", param: "records" });
  }
  const ops = records.map((r, i) => {
    if (r === null || typeof r !== "object" || Array.isArray(r)) return r;
    const { key, intent, ...x } = r as Record<string, unknown>;
    // A record is located by its key alone: the operation would ask for a row or an entity.
    if (key === undefined) {
      throw invalid("a record's key is required", { reason: "missing", param: `records/${i}/key` });
    }
    // An op by source key takes update or correct (05 §2); the operation would name the key.
    // null is not given, as the operation takes an op's intent.
    if (intent != null && intent !== "update" && intent !== "correct") {
      throw invalid("a record's intent is update or correct", {
        reason: "malformed",
        param: `records/${i}/intent`,
      });
    }
    return {
      intent: intent ?? "update",
      ...(table !== undefined ? { table } : {}),
      ...(key !== undefined ? { external_key: key } : {}),
      ...x,
    };
  });
  return {
    params: { ...rest, ops },
    paramOf: (p) => {
      const m = /^ops(?:\/(\d+)(?:\/([^/]+)(\/.*)?)?)?$/.exec(p);
      if (m === null) return p;
      if (m[1] === undefined) return "records";
      if (m[2] === "table") return "table";
      if (m[2] === undefined) return `records/${m[1]}`;
      return `records/${m[1]}/${m[2] === "external_key" ? "key" : m[2]}${m[3] ?? ""}`;
    },
  };
}

/** What each write tool refuses inside its arguments (05 §2). */
export const WRITE_TOOL_REFUSE: Readonly<
  Record<WriteToolName, (args: Args) => string | undefined>
> = {
  record_write: refuseInOps("ops", ["revert", "premises", "evidence"]),
  record_undo: refuseLevel,
  record_upsert: refuseInRecords,
};

/** How each write tool's arguments become `write`'s. */
export const WRITE_TOOL_CONTRACT: Readonly<Record<WriteToolName, (args: Args) => WriteToolCall>> = {
  record_write: writeOf,
  record_undo: undoOf,
  record_upsert: upsertOf,
};

/**
 * A write tool's whole arguments as the contract's `write` takes them, as the MCP tool takes them:
 * a top-level argument it does not list, or a field inside it MCP does not expose, refused
 * (`ToolArgumentError`); `task` and `idempotency_key` apart, to go with the call; the rest
 * converted (`params`), with the way back to the tool's names (`paramOf`).
 */
export function writeToolCall(
  tool: WriteToolName,
  args: Args,
): WriteToolCall & { readonly task?: unknown; readonly idempotencyKey?: unknown } {
  const notListed =
    Object.keys(args).find((k) => !WRITE_TOOL_PARAMS[tool].includes(k)) ??
    WRITE_TOOL_REFUSE[tool](args);
  if (notListed !== undefined) {
    throw invalid("not a parameter of this tool", { reason: "malformed", param: notListed });
  }
  const { task, idempotency_key, ...own } = args;
  for (const [param, v] of [
    ["task", task],
    ["idempotency_key", idempotency_key],
  ] as const) {
    if (v !== undefined && typeof v !== "string") {
      throw invalid(`${param} is a string`, { reason: "malformed", param });
    }
  }
  return {
    ...WRITE_TOOL_CONTRACT[tool](own),
    ...(task !== undefined ? { task } : {}),
    ...(idempotency_key !== undefined ? { idempotencyKey: idempotency_key } : {}),
  };
}
