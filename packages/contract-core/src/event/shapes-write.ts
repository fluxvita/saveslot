// Block shape checks of a write's events (docs/zh-CN/spec/09-event-format.md §5.6 `source.recorded`,
// §5.7 `write.head`, `write.base` and `write.derived`, §5.8 the pending item events, §5.10
// `premise.changed`), shape by shape,
// as the types in ./blocks.ts give them. Shapes only: whether a field ID exists in the schema, or whether a
// value fits the field's type, is the kernel's check.
//
// Not here yet, so still `unsupported`: the blocks of later phases (`refs`).

import { check, type Issues, isObject, type Json, keys, type ShapeChecker, str } from "./check.ts";
import {
  CANDIDATE_CAUSES,
  EVENT_DECISIONS,
  EXISTENCE_SCOPES,
  FIELD_STATUSES,
  INTENTS,
  LITERAL_RESULTS,
  PREMISE_RANGES,
  PREMISE_REASONS,
  PREMISE_VER_BASES,
  REFRESH_CAUSES,
  SOURCE_KINDS,
  SOURCE_LEVELS,
  SUPERSEDED_REASONS,
  SV_BASES,
  VER_BASES,
} from "./enums.ts";
import {
  isCanonicalDecimal,
  isDate,
  isEventInteger,
  isHash,
  isId,
  isInstant,
  isRawDecimal,
} from "./values.ts";

// --- values --------------------------------------------------------------------------------------

export const oneOf = (list: readonly string[], v: Json) => (list as readonly Json[]).includes(v);
const seq = (v: Json) => isEventInteger(v) && v >= 1;
export const int = (v: Json) => isEventInteger(v);
export const id = (kind: Parameters<typeof isId>[0], v: Json) => str(v) && isId(kind, v);
const point = (v: Json): v is string => str(v) && (isDate(v) || isInstant(v));

export function interval(v: Json, at: string, issues: Issues): void {
  if (!keys(v, at, ["from"], ["to"], issues)) return;
  const from = v["from"];
  check(point(from), at, "from", issues);
  if ("to" in v) {
    const to = v["to"];
    check(point(to), at, "to", issues);
    if (point(from) && point(to)) {
      check(isDate(from) === isDate(to), at, "from and to of one granularity", issues);
      check(from < to, at, "to after from", issues);
    }
  }
}

/**
 * An interval on existence as a contribution's span or an item's entry writes it (§1.2, §5.7, §5.8):
 * a missing end is open, `{to}` open at the start (a write-back that takes back a revoke of the
 * whole time, cut by another item), `{}` the whole time. Both ends given: one granularity, `to`
 * after `from`. A field's spans and entries always have a start (`interval`).
 */
export function openInterval(v: Json, at: string, issues: Issues): void {
  if (!keys(v, at, [], ["from", "to"], issues)) return;
  if ("from" in v) check(point(v["from"]), at, "from", issues);
  if ("to" in v) check(point(v["to"]), at, "to", issues);
  const from = v["from"];
  const to = v["to"];
  if (point(from) && point(to)) {
    check(isDate(from) === isDate(to), at, "from and to of one granularity", issues);
    check(from < to, at, "to after from", issues);
  }
}

/** A field value (§1.3); `raw`: as the caller gave it (`ops/<i>/set`), else normalized. */
export function value(v: Json, at: string, issues: Issues, raw = false): void {
  if (v === null || str(v) || typeof v === "boolean") return;
  if (!isObject(v)) {
    issues.push(`${at}: not a field value`);
    return;
  }
  if ("instant" in v) {
    if (!keys(v, at, ["instant", "zone"], [], issues)) return;
    check(str(v["instant"]) && isInstant(v["instant"]), at, "instant", issues);
    check(str(v["zone"]) && v["zone"] !== "", at, "zone", issues);
    return;
  }
  if (!keys(v, at, ["value", "unit"], [], issues)) return;
  const d = v["value"];
  check(str(d) && (raw ? isRawDecimal(d) : isCanonicalDecimal(d)), at, "decimal", issues);
  check(str(v["unit"]) && v["unit"] !== "", at, "unit", issues);
}

export function contribution(v: Json, at: string, issues: Issues): void {
  if (isObject(v) && "existence" in v) {
    if (!keys(v, at, ["event", "existence"], [], issues)) return;
    check(seq(v["event"]), at, "event", issues);
    check(int(v["existence"]), at, "existence", issues);
    return;
  }
  if (!keys(v, at, ["event", "field", "k"], [], issues)) return;
  check(seq(v["event"]), at, "event", issues);
  check(id("field", v["field"]), at, "field", issues);
  check(int(v["k"]), at, "k", issues);
}

export function list(
  v: Json,
  at: string,
  issues: Issues,
  each: ShapeChecker,
  nonEmpty = false,
): void {
  if (!Array.isArray(v)) {
    issues.push(`${at}: not an array`);
    return;
  }
  check(!nonEmpty || v.length > 0, at, "empty", issues);
  v.forEach((x, i) => {
    each(x, `${at}[${i}]`, issues);
  });
}

export const deps: ShapeChecker = (v, at, issues) => list(v, at, issues, contribution);

export function tableTarget(v: Record<string, Json>, at: string, issues: Issues): void {
  check(id("table", v["table"]), at, "table", issues);
  const row = "row" in v;
  check(row !== "entity" in v, at, "exactly one of row and entity", issues);
  if (row) check(id("row", v["row"]), at, "row", issues);
  else if ("entity" in v) check(id("entity", v["entity"]), at, "entity", issues);
}

/** A revert record entry (§5.7): (event, field) or (event, existence), never an index. */
function revertTarget(extra: readonly string[]): ShapeChecker {
  return (v, at, issues) => {
    const onExistence = isObject(v) && "existence" in v;
    const req = onExistence ? ["event", "existence"] : ["event", "field"];
    if (!keys(v, at, req, extra, issues)) return;
    check(seq(v["event"]), at, "event", issues);
    if (onExistence) check(v["existence"] === true, at, "existence", issues);
    else check(id("field", v["field"]), at, "field", issues);
    if ("later" in v) check(v["later"] === true, at, "later", issues);
    if ("by_op" in v) check(int(v["by_op"]), at, "by_op", issues);
  };
}

function versions(v: Record<string, Json>, at: string, issues: Issues): void {
  check(int(v["ruleset_version"]), at, "ruleset_version", issues);
  check(int(v["policy_version"]), at, "policy_version", issues);
}

export const slotCtx =
  (literal: "required" | "absent"): ShapeChecker =>
  (v, at, issues) => {
    const base = ["now", "today", "ruleset_version", "policy_version"];
    const req = literal === "required" ? [...base, "literal_checker"] : base;
    if (!keys(v, at, req, [], issues)) return;
    check(str(v["now"]) && isInstant(v["now"]), at, "now", issues);
    check(str(v["today"]) && isDate(v["today"]), at, "today", issues);
    versions(v, at, issues);
    if ("literal_checker" in v) check(str(v["literal_checker"]), at, "literal_checker", issues);
  };

// --- shapes --------------------------------------------------------------------------------------

/**
 * An entry on the unit "existence" (09 §5.8): a revoked stretch, `{field: "existence", revoked:
 * true, valid?, op, deps}`, `op` the revoke; or a stretch with a value, `{field: "existence",
 * valid?, deps}`. A stretch neither covers has no value, and not from a revoke.
 */
function existenceEntry(v: Record<string, unknown>, at: string, issues: string[]): void {
  if (!("revoked" in v)) {
    if (!keys(v, at, ["field", "deps"], ["valid"], issues)) return;
    if ("valid" in v) openInterval(v["valid"], `${at}.valid`, issues);
    deps(v["deps"], `${at}.deps`, issues);
    return;
  }
  if (!keys(v, at, ["field", "revoked", "op", "deps"], ["valid"], issues)) return;
  check(v["revoked"] === true, at, "revoked", issues);
  check(int(v["op"]), at, "op", issues);
  if ("valid" in v) openInterval(v["valid"], `${at}.valid`, issues);
  deps(v["deps"], `${at}.deps`, issues);
}

export const WRITE_SHAPES: Record<string, ShapeChecker> = {
  // §5.7 write.derived
  DerivedTarget(v, at, issues) {
    const req = ["table", "rule", "rule_version", "partition", "read_pos", "reads", "emptied"];
    if (!keys(v, at, req, [], issues)) return;
    check(id("table", v["table"]), at, "table", issues);
    check(id("rule", v["rule"]), at, "rule", issues);
    check(int(v["rule_version"]) && v["rule_version"] >= 1, at, "rule_version", issues);
    check(id("partition", v["partition"]), at, "partition", issues);
    // The seq of the last event of its operation before the derived refresh began (the same for
    // every derived write of the operation): a member event, after its head.
    check(int(v["read_pos"]) && v["read_pos"] >= 1, at, "read_pos", issues);
    list(
      v["reads"],
      `${at}.reads`,
      issues,
      (r, rat, ris) => {
        if (!keys(r, rat, ["table"], [], ris)) return;
        check(id("table", r["table"]), rat, "table", ris);
      },
      true,
    );
    // One spelling of a read set: no table twice, in ascending string order of the IDs ("t10"
    // before "t2").
    const reads = v["reads"];
    if (Array.isArray(reads)) {
      const ids = reads.map((r) => (isObject(r) ? r["table"] : undefined));
      if (ids.every((x): x is string => str(x))) {
        check(
          ids.every((x, i) => i === 0 || (ids[i - 1] as string) < x),
          `${at}.reads`,
          "not in ascending order without repeats",
          issues,
        );
      }
    }
    check(typeof v["emptied"] === "boolean", at, "emptied", issues);
  },
  DerivedKey(v, at, issues) {
    if (!keys(v, at, ["values"], [], issues)) return;
    list(v["values"], `${at}.values`, issues, (x, xat, xis) => value(x, xat, xis));
  },
  Checksum(v, at, issues) {
    if (!keys(v, at, ["checksum"], [], issues)) return;
    check(str(v["checksum"]) && isHash(v["checksum"]), at, "checksum", issues);
  },
  // §5.1
  WriteCtx: slotCtx("required"),
  // §5.1: `literal_checker` only on write.head (a decision's write checks nothing literally).
  ResolveCtx: slotCtx("absent"),
  Task(v, at, issues) {
    check(str(v) && v !== "", at, "task", issues);
  },
  RequestKey(v, at, issues) {
    if (!keys(v, at, ["key"], [], issues)) return;
    check(str(v["key"]) && v["key"] !== "", at, "key", issues);
  },
  Idempotency(v, at, issues) {
    if (!keys(v, at, ["key", "fingerprint"], [], issues)) return;
    check(str(v["key"]) && v["key"] !== "", at, "key", issues);
    check(str(v["fingerprint"]) && isHash(v["fingerprint"]), at, "fingerprint", issues);
  },

  // §5.6 source.recorded
  SourceTarget(v, at, issues) {
    if (!keys(v, at, ["source_id", "kind", "level"], ["op_index"], issues)) return;
    check(id("source", v["source_id"]), at, "source_id", issues);
    check(oneOf(SOURCE_KINDS, v["kind"]), at, "kind", issues);
    check(oneOf(SOURCE_LEVELS, v["level"]), at, "level", issues);
    if ("op_index" in v) {
      const tied = v["kind"] === "api_call" || v["kind"] === "page_action";
      check(tied, at, "op_index only on api_call or page_action", issues);
      check(int(v["op_index"]), at, "op_index", issues);
    } else check(v["kind"] !== "page_action", at, "op_index required on page_action", issues);
  },
  SourceText(v, at, issues) {
    if (!keys(v, at, ["text"], [], issues)) return;
    check(str(v["text"]), at, "text", issues);
  },
  SourceFile(v, at, issues) {
    if (!keys(v, at, ["name", "mime", "size"], ["sha256", "origin", "excerpt"], issues)) return;
    check(str(v["name"]), at, "name", issues);
    check(str(v["mime"]), at, "mime", issues);
    check(int(v["size"]), at, "size", issues);
    if ("sha256" in v) check(str(v["sha256"]) && isHash(v["sha256"]), at, "sha256", issues);
    if ("origin" in v) check(str(v["origin"]), at, "origin", issues);
    if ("excerpt" in v) check(str(v["excerpt"]), at, "excerpt", issues);
  },
  SourceRequest(v, at, issues) {
    check(isObject(v), at, "not an object", issues);
  },
  StatedAt(v, at, issues) {
    if (!keys(v, at, ["at"], [], issues)) return;
    check(str(v["at"]) && isInstant(v["at"]), at, "at", issues);
  },

  // §5.7 write.head
  WriteRequest(v, at, issues) {
    if (!keys(v, at, ["sv", "sv_basis", "op_count"], [], issues)) return;
    check(int(v["sv"]), at, "sv", issues);
    check(oneOf(SV_BASES, v["sv_basis"]), at, "sv_basis", issues);
    check(int(v["op_count"]) && (v["op_count"] as number) >= 1, at, "op_count", issues);
  },
  WriteOrigin(v, at, issues) {
    if (!keys(v, at, ["artifact", "rev"], [], issues)) return;
    check(id("artifact", v["artifact"]), at, "artifact", issues);
    check(int(v["rev"]) && (v["rev"] as number) >= 1, at, "rev", issues);
  },
  OpTarget(v, at, issues) {
    const opt = ["row", "entity", "by_entity_key", "by_external_key", "key_from", "created", "ver"];
    if (!keys(v, at, ["table", "intent"], opt, issues)) return;
    tableTarget(v, at, issues);
    check(oneOf(INTENTS, v["intent"]), at, "intent", issues);
    for (const flag of ["by_entity_key", "by_external_key", "created"]) {
      if (flag in v) check(v[flag] === true, at, flag, issues);
    }
    if ("key_from" in v) check(id("row", v["key_from"]), at, "key_from", issues);
    check(!(v["by_entity_key"] && v["by_external_key"]), at, "one way to locate", issues);
    // A write by external key (04-write-and-read «Writing by external key»): an update or a correction of a
    // row (keys are on event and timeless tables only), never one given a key from another row
    // (`key_from` is an update by `row` adding a key).
    if (v["by_external_key"] === true) {
      check(
        v["intent"] === "update" || v["intent"] === "correct",
        at,
        "intent of a write by external key",
        issues,
      );
      check(!("entity" in v), at, "by_external_key on an entity", issues);
      check(!("key_from" in v), at, "key_from on a write by external key", issues);
    }
    // An insert has no `ver` (§5.7: "When adding there is no `ver`").
    check(!(v["intent"] === "insert" && "ver" in v), at, "ver on an insert", issues);
    if ("ver" in v) {
      const ver = v["ver"];
      if (keys(ver, `${at}.ver`, ["op", "restore_count", "basis"], ["current"], issues)) {
        check(int(ver["op"]), `${at}.ver`, "op", issues);
        check(int(ver["restore_count"]), `${at}.ver`, "restore_count", issues);
        check(oneOf(VER_BASES, ver["basis"]), `${at}.ver`, "basis", issues);
        // §5.2: only when true; a version the op took from its own request or a key has none.
        if ("current" in ver) {
          check(ver["current"] === true, `${at}.ver`, "current", issues);
          check(
            ver["basis"] === "explicit" || ver["basis"] === "fallback",
            `${at}.ver`,
            "current on this basis",
            issues,
          );
        }
        if (ver["basis"] === "external_key") {
          check(
            v["by_external_key"] === true,
            at,
            "external_key basis without by_external_key",
            issues,
          );
        }
      }
    }
  },
  RawValue(v, at, issues) {
    value(v, at, issues, true);
  },
  // §5.7 `ops/<i>/premises/<j>`: a target, its fields (absent: the whole row), the version seen, the
  // kind of business time and the state when written. A row (an event or timeless table) has no
  // business time, so `whole`; an entity (a state table) never. A declaration that saw its premise
  // already changed names the reason and the first op after the seen version that changed it.
  Premise(v, at, issues) {
    const opt = ["row", "entity", "fields", "reason", "since"];
    if (!keys(v, at, ["table", "ver", "range", "state"], opt, issues)) return;
    tableTarget(v, at, issues);
    if ("fields" in v) WRITE_SHAPES["FieldIdList"]?.(v["fields"], `${at}.fields`, issues);
    const ver = v["ver"];
    if (keys(ver, `${at}.ver`, ["op", "restore_count", "basis"], [], issues)) {
      check(int(ver["op"]), `${at}.ver`, "op", issues);
      check(int(ver["restore_count"]), `${at}.ver`, "restore_count", issues);
      check(oneOf(PREMISE_VER_BASES, ver["basis"]), `${at}.ver`, "basis", issues);
    }
    check(oneOf(PREMISE_RANGES, v["range"]), at, "range", issues);
    if (oneOf(PREMISE_RANGES, v["range"]))
      check((v["range"] === "whole") === "row" in v, at, "range whole exactly on a row", issues);
    if (v["state"] === "current") {
      check(
        !("reason" in v) && !("since" in v),
        at,
        "reason or since on a current premise",
        issues,
      );
    } else if (v["state"] === "changed") {
      check(oneOf(PREMISE_REASONS, v["reason"]), at, "reason", issues);
      check(int(v["since"]), at, "since", issues);
      // `since` is after the position seen, not after `ver.op`: a ver given before a restore is
      // recorded as given, and where it reads goes by the restore point (04-contract §15), which
      // this event does not carry. apply keeps that invariant (apply/premises.ts).
    } else issues.push(`${at}: state`);
  },
  // §5.7 `ops/<i>/premise_valid/<j>`: a point or a stretch, aligned to the target's table; `deps`
  // when it was taken from another contribution.
  PremiseValid(v, at, issues) {
    const which = isObject(v) && "at" in v ? "at" : "during";
    if (!keys(v, at, [which], ["deps"], issues)) return;
    if (which === "at") check(point(v["at"]), at, "at", issues);
    else interval(v["during"], `${at}.during`, issues);
    if ("deps" in v) list(v["deps"], `${at}.deps`, issues, contribution, true);
  },
  // §5.7 `ops/<i>/premise_covers`: absent when there are none, so never empty; each item once,
  // an item being (event, field or existence, k) whatever order its keys are written in.
  PremiseCovers(v, at, issues) {
    list(v, at, issues, contribution, true);
    if (Array.isArray(v)) {
      const seen = v.map((x) =>
        isObject(x)
          ? "existence" in x
            ? `${String(x["event"])}/existence/${String(x["existence"])}`
            : `${String(x["event"])}/${String(x["field"])}/${String(x["k"])}`
          : JSON.stringify(x),
      );
      check(new Set(seen).size === seen.length, at, "an item twice", issues);
    }
  },
  PremisesCleared(v, at, issues) {
    check(v === true, at, "premises_cleared", issues);
  },
  FieldIdList(v, at, issues) {
    // Absent when there are none (§5.7): never empty.
    list(v, at, issues, (x, a, is) => check(id("field", x), a, "field", is), true);
    if (Array.isArray(v)) check(new Set(v).size === v.length, at, "duplicate field", issues);
  },
  ValidParam(v, at, issues) {
    if (!keys(v, at, ["from", "to"], [], issues)) return;
    const end = (e: Json, a: string, modes: readonly string[]) => {
      if (isObject(e) && e["mode"] === "given") {
        if (keys(e, a, ["mode", "value"], [], issues)) check(point(e["value"]), a, "value", issues);
      } else if (keys(e, a, ["mode"], [], issues))
        check(oneOf(modes, e["mode"]), a, "mode", issues);
    };
    end(v["from"], `${at}.from`, ["now", "corrected_span"]);
    end(v["to"], `${at}.to`, ["open", "next_change", "corrected_span"]);
    const span = (e: Json) => isObject(e) && e["mode"] === "corrected_span";
    check(span(v["from"]) === span(v["to"]), at, "corrected_span on both ends", issues);
    // Both ends given: one granularity, the end after the start.
    const given = (e: Json) => (isObject(e) && e["mode"] === "given" ? e["value"] : undefined);
    const from = given(v["from"]);
    const to = given(v["to"]);
    if (point(from) && point(to)) {
      check(isDate(from) === isDate(to), at, "from and to of one granularity", issues);
      check(from < to, at, "to after from", issues);
    }
  },
  OpRevert(v, at, issues) {
    if (!keys(v, at, ["undo_op", "include_later"], [], issues)) return;
    check(int(v["undo_op"]), at, "undo_op", issues);
    check(typeof v["include_later"] === "boolean", at, "include_later", issues);
  },
  // `ops/<i>/refs` (data): the temporary name the op declared (`as`), the caller's text, 1 to 64
  // letters, digits, `_` and `-` (04-contract «The temporary name as»).
  Refs(v, at, issues) {
    if (!keys(v, at, ["as"], [], issues)) return;
    check(typeof v["as"] === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v["as"]), at, "as", issues);
  },
  Acknowledge(v, at, issues) {
    check(Array.isArray(v) && v.length === 1 && v[0] === "overwrite", at, "acknowledge", issues);
  },
  // `ops/<i>/baseline`: field ID → the operation number of that field's sync baseline position, a
  // position in the log (never empty: an op by key hitting a row writes at least one field).
  Baseline(v, at, issues) {
    if (!isObject(v)) {
      check(false, at, "baseline", issues);
      return;
    }
    const fields = Object.keys(v);
    check(fields.length > 0, at, "empty baseline", issues);
    for (const f of fields) {
      check(isId("field", f), at, `field ${f}`, issues);
      check(int(v[f]) && (v[f] as number) >= 1, at, `operation number of ${f}`, issues);
    }
  },

  // §5.7 write.base
  WriteBaseTarget(v, at, issues) {
    const req = ["table", "intent", "sv", "cause"];
    if (!keys(v, at, req, ["row", "entity", "created", "op_index", "item"], issues)) return;
    tableTarget(v, at, issues);
    check(oneOf(INTENTS, v["intent"]), at, "intent", issues);
    // A schema version: versions are numbered from 1 (09 §5.5).
    check(int(v["sv"]) && (v["sv"] as number) >= 1, at, "sv", issues);
    if ("created" in v) check(v["created"] === true, at, "created", issues);
    if (v["cause"] === "request") {
      check(int(v["op_index"]), at, "op_index", issues);
      check(!("item" in v), at, "item only with cause resolve", issues);
    } else if (v["cause"] === "resolve") {
      check(id("item", v["item"]), at, "item", issues);
      check(!("op_index" in v), at, "op_index only with cause request", issues);
    } else issues.push(`${at}: cause`);
  },
  FieldItem(v, at, issues) {
    const kind = isObject(v) ? ["value", "no_value", "uncovered"].filter((k) => k in v) : [];
    check(kind.length === 1, at, "exactly one of value, no_value, uncovered", issues);
    if (!keys(v, at, ["status", ...kind.slice(0, 1)], [], issues)) return;
    check(oneOf(FIELD_STATUSES, v["status"]), at, "status", issues);
    if (kind[0] === "value") value(v["value"], `${at}.value`, issues);
    else if (kind[0] !== undefined) check(v[kind[0]] === true, at, kind[0], issues);
  },
  Sources(v, at, issues) {
    list(
      v,
      at,
      issues,
      (e, a, is) => {
        if (isObject(e) && e["kind"] === "schema_const") {
          if (keys(e, a, ["kind", "sv", "field"], [], is)) {
            check(int(e["sv"]), a, "sv", is);
            check(id("field", e["field"]), a, "field", is);
          }
          return;
        }
        const from = isObject(e) && "carried" in e ? "carried" : "source";
        if (!keys(e, a, ["kind", from], [], is)) return;
        check(e["kind"] === "value", a, "kind", is);
        if (from === "source") check(seq(e["source"]), a, "source", is);
        else {
          const c = e["carried"];
          if (isObject(c) && "existence" in c) is.push(`${a}: carried from a field item`);
          else contribution(c, `${a}.carried`, is);
        }
      },
      true,
    );
  },
  Literal(v, at, issues) {
    if (!keys(v, at, ["segments"], [], issues)) return;
    list(
      v["segments"],
      `${at}.segments`,
      issues,
      (e, a, is) => {
        if (!keys(e, a, ["source", "result"], [], is)) return;
        check(seq(e["source"]), a, "source", is);
        check(oneOf(LITERAL_RESULTS, e["result"]), a, "result", is);
      },
      true,
    );
  },
  Span(v, at, issues) {
    const which = isObject(v) ? ["valid", "seen_valid"].filter((k) => k in v) : [];
    check(which.length === 1, at, "exactly one of valid and seen_valid", issues);
    if (!keys(v, at, which.slice(0, 1), ["deps"], issues)) return;
    // A field's span always has a start: only existence takes back a revoke of the whole time (§1.2).
    if (which[0] !== undefined) interval(v[which[0]], `${at}.${which[0]}`, issues);
    if ("deps" in v) deps(v["deps"], `${at}.deps`, issues);
  },
  ExistenceItem(v, at, issues) {
    if (!keys(v, at, ["status", "scope"], ["restored"], issues)) return;
    // Existence has no corroboration: a revoke or a restore is applied, a candidate or awaiting.
    check(
      oneOf(FIELD_STATUSES, v["status"]) && v["status"] !== "corroborated",
      at,
      "status",
      issues,
    );
    check(oneOf(EXISTENCE_SCOPES, v["scope"]), at, "scope", issues);
    if ("restored" in v) check(v["restored"] === true, at, "restored", issues);
  },
  ExistenceSpan(v, at, issues) {
    if (!keys(v, at, ["valid"], ["deps"], issues)) return;
    openInterval(v["valid"], `${at}.valid`, issues);
    if ("deps" in v) deps(v["deps"], `${at}.deps`, issues);
  },
  SourceSeqList(v, at, issues) {
    list(v, at, issues, (x, a, is) => check(seq(x), a, "seq", is), true);
    if (Array.isArray(v)) check(new Set(v).size === v.length, at, "duplicate seq", issues);
  },
  Ack(v, at, issues) {
    // A stretch that had a value (`value`, `op`) or none (`no_value`): exactly one of the two.
    const had = isObject(v) && "value" in v;
    const none = isObject(v) && "no_value" in v;
    check(had !== none, at, "exactly one of value and no_value", issues);
    const req = ["field", "valid", "deps", ...(none ? ["no_value"] : ["value", "op"])];
    if (!keys(v, at, req, [], issues)) return;
    check(id("field", v["field"]), at, "field", issues);
    interval(v["valid"], `${at}.valid`, issues);
    if (none) check(v["no_value"] === true, at, "no_value", issues);
    else {
      value(v["value"], `${at}.value`, issues);
      check(int(v["op"]), at, "op", issues);
    }
    deps(v["deps"], `${at}.deps`, issues);
  },
  Revert(v, at, issues) {
    if (isObject(v) && "as_of_op" in v) {
      if (!keys(v, at, ["as_of_op", "item", "items"], [], issues)) return;
      check(int(v["as_of_op"]), at, "as_of_op", issues);
      check(id("item", v["item"]), at, "item", issues);
      list(v["items"], `${at}.items`, issues, revertTarget([]));
      return;
    }
    if (!keys(v, at, ["before_op", "items"], ["skipped"], issues)) return;
    check(int(v["before_op"]), at, "before_op", issues);
    list(v["items"], `${at}.items`, issues, revertTarget(["later"]));
    if ("skipped" in v) {
      list(v["skipped"], `${at}.skipped`, issues, (e, a, is) => {
        check(isObject(e) && "by_op" in e, a, "by_op", is);
        revertTarget(["by_op"])(e, a, is);
      });
    }
  },
  Take(v, at, issues) {
    if (!keys(v, at, ["item", "candidate", "merge_base_op", "items"], ["filled"], issues)) return;
    check(id("item", v["item"]), at, "item", issues);
    check(int(v["candidate"]), at, "candidate", issues);
    check(int(v["merge_base_op"]), at, "merge_base_op", issues);
    list(v["items"], `${at}.items`, issues, revertTarget([]));
    // The revokes the take filled: entries on existence only, each once, absent when there are
    // none. Only on a state table (a cross-block rule of write.base).
    if ("filled" in v) {
      const f = v["filled"];
      check(Array.isArray(f) && f.length > 0, at, "filled", issues);
      list(f, `${at}.filled`, issues, (e, a, is) => {
        check(isObject(e) && e["existence"] === true, a, "existence", is);
        revertTarget([])(e, a, is);
      });
      if (Array.isArray(f)) {
        const events = f.map((e) => (isObject(e) ? e["event"] : undefined));
        check(new Set(events).size === events.length, at, "filled: each revoke once", issues);
      }
    }
  },

  // §5.8 pending items
  ItemCreatedTarget(v, at, issues) {
    const type = isObject(v) ? v["type"] : undefined;
    const common = ["item", "type", "reason", "ruleset_version", "policy_version"];
    if (type === "schema_change") {
      if (!keys(v, at, [...common, "draft"], [], issues)) return;
      check(v["reason"] === "schema_change" && id("draft", v["draft"]), at, "draft", issues);
    } else {
      const req = [...common, "table", "origin_event"];
      const opt = ["row", "entity", "unit", "merge_base_op", "related_item"];
      if (!keys(v, at, req, opt, issues)) return;
      tableTarget(v, at, issues);
      check(seq(v["origin_event"]), at, "origin_event", issues);
      const reasons: Record<string, readonly string[]> = {
        conflict: ["stale_write", "restored_candidate"],
        awaiting_confirmation: [
          "overwrites_change_point",
          "referenced_row",
          "undo_includes_later",
          "undo_hides_later",
          "conflict_cleared_by_deletion",
          "other_writer",
        ],
        flagged: ["duplicate_keys"],
      };
      const allowed =
        typeof type === "string" && Object.hasOwn(reasons, type) ? reasons[type] : undefined;
      check(allowed !== undefined && oneOf(allowed, v["reason"]), at, "type and reason", issues);
      check("unit" in v || type === "flagged", at, "unit", issues);
      if ("unit" in v) {
        const u = v["unit"];
        const ok =
          Array.isArray(u) &&
          u.length > 0 &&
          ((u.length === 1 && u[0] === "existence") ||
            (u.every((f) => id("field", f)) && new Set(u).size === u.length));
        check(ok, at, "unit", issues);
      }
      check("merge_base_op" in v === (type === "conflict"), at, "merge_base_op", issues);
      if ("merge_base_op" in v) check(int(v["merge_base_op"]), at, "merge_base_op", issues);
      const restored = v["reason"] === "restored_candidate";
      check("related_item" in v === restored, at, "related_item", issues);
      if (restored) check(id("item", v["related_item"]), at, "related_item", issues);
    }
    check(id("item", v["item"]), at, "item", issues);
    versions(v, at, issues);
  },
  /**
   * The item's interval as its spans: at least one, by start, neither overlapping nor touching
   * (touching ones are one span), of one granularity; only the first one may be open at the start
   * (`{to}`, a write-back over the whole time cut by another item), only the last one at the end.
   * The whole time is `[{}]`, both the first span and the last.
   */
  ScopeValid(v, at, issues) {
    if (!keys(v, at, ["spans", "deps"], [], issues)) return;
    const spans = v["spans"];
    if (!Array.isArray(spans) || spans.length === 0) {
      issues.push(`${at}.spans: at least one span`);
    } else {
      /** A span's one point that tells its granularity: its start, or its end when open there. */
      const pointOf = (s: Json) =>
        isObject(s)
          ? point(s["from"])
            ? s["from"]
            : point(s["to"])
              ? s["to"]
              : undefined
          : undefined;
      spans.forEach((s, i) => {
        const where = `${at}.spans[${i}]`;
        if (i === 0) {
          openInterval(s, where, issues);
          // Open at both ends: the whole time, which meets every other span.
          if (isObject(s) && !("from" in s) && !("to" in s)) {
            check(spans.length === 1, at, "the whole time alone", issues);
          }
        } else {
          interval(s, where, issues);
        }
        // One granularity: every span by date, or every one by instant.
        const first = pointOf(spans[0]);
        const here = pointOf(s);
        if (i > 0 && first !== undefined && here !== undefined) {
          check(isDate(first) === isDate(here), at, "spans of one granularity", issues);
        }
        const prev = i > 0 ? spans[i - 1] : undefined;
        if (isObject(prev)) {
          check("to" in prev, at, "only the last span open", issues);
          if (isObject(s) && "to" in prev && point(prev["to"]) && point(s["from"])) {
            check(prev["to"] < s["from"], at, "spans by start, apart", issues);
          }
        }
      });
    }
    deps(v["deps"], `${at}.deps`, issues);
  },
  CurrentEntry(v, at, issues) {
    if (isObject(v) && v["field"] === "existence") {
      existenceEntry(v, at, issues);
      return;
    }
    if (!keys(v, at, ["field", "value", "op", "deps"], ["valid"], issues)) return;
    check(id("field", v["field"]), at, "field", issues);
    check(int(v["op"]), at, "op", issues);
    value(v["value"], `${at}.value`, issues);
    if ("valid" in v) interval(v["valid"], `${at}.valid`, issues);
    deps(v["deps"], `${at}.deps`, issues);
  },
  // §5.7 `duplicate`: the rows a new row matched, 1 to 10, each once; the `duplicate_keys` group
  // that matched, its fields each once.
  Duplicate(v, at, issues) {
    if (!keys(v, at, ["matched", "keys", "deps"], [], issues)) return;
    const m = v["matched"];
    if (!Array.isArray(m)) check(false, `${at}.matched`, "not an array", issues);
    else {
      check(m.length >= 1 && m.length <= MATCHED_MAX, `${at}.matched`, "1 to 10 rows", issues);
      m.forEach((r, i) => {
        check(id("row", r), `${at}.matched[${i}]`, "a row ID", issues);
      });
      check(new Set(m).size === m.length, `${at}.matched`, "a row twice", issues);
    }
    const k = v["keys"];
    if (!Array.isArray(k)) check(false, `${at}.keys`, "not an array", issues);
    else {
      check(k.length >= 1, `${at}.keys`, "empty", issues);
      k.forEach((f, i) => {
        check(id("field", f), `${at}.keys[${i}]`, "a field ID", issues);
      });
      check(new Set(k).size === k.length, `${at}.keys`, "duplicate field", issues);
    }
    deps(v["deps"], `${at}.deps`, issues);
  },
  // §5.8 `matched/<k>`: the other row of a duplicate match.
  Matched(v, at, issues) {
    if (!keys(v, at, ["row", "deps"], [], issues)) return;
    check(id("row", v["row"]), at, "row", issues);
    deps(v["deps"], `${at}.deps`, issues);
  },
  Candidate(v, at, issues) {
    if (!keys(v, at, ["event", "intent", "seen", "cause", "items", "deps"], [], issues)) return;
    check(seq(v["event"]), at, "event", issues);
    check(oneOf(INTENTS, v["intent"]), at, "intent", issues);
    const seen = v["seen"];
    if (keys(seen, `${at}.seen`, ["op", "restore_count"], [], issues)) {
      check(int(seen["op"]), `${at}.seen`, "op", issues);
      check(int(seen["restore_count"]), `${at}.seen`, "restore_count", issues);
    }
    check(oneOf(CANDIDATE_CAUSES, v["cause"]), at, "cause", issues);
    list(
      v["items"],
      `${at}.items`,
      issues,
      (e, a, is) => {
        if (isObject(e) && "existence" in e) {
          if (!keys(e, a, ["existence"], ["valid"], is)) return;
          check(int(e["existence"]), a, "existence", is);
          if ("valid" in e) openInterval(e["valid"], `${a}.valid`, is);
        } else {
          if (!keys(e, a, ["field", "k", "value"], ["valid"], is)) return;
          check(id("field", e["field"]), a, "field", is);
          check(int(e["k"]), a, "k", is);
          value(e["value"], `${a}.value`, is);
          if ("valid" in e) interval(e["valid"], `${a}.valid`, is);
        }
      },
      true,
    );
    // A revoke candidate has its existence item only; any other has field items only.
    if (Array.isArray(v["items"])) {
      const ex = v["items"].filter((e) => isObject(e) && "existence" in e).length;
      if (v["intent"] === "revoke") {
        check(ex === 1 && v["items"].length === 1, at, "a revoke candidate's items", issues);
      } else check(ex === 0, at, "an existence item on a candidate that is not a revoke", issues);
    }
    deps(v["deps"], `${at}.deps`, issues);
  },
  /** `previous/<n>`: a field's value at the merge base, or an entry on the unit "existence". */
  PreviousEntry(v, at, issues) {
    if (isObject(v) && v["field"] === "existence") {
      existenceEntry(v, at, issues);
      return;
    }
    if (!keys(v, at, ["field", "value", "deps"], ["valid"], issues)) return;
    check(id("field", v["field"]), at, "field", issues);
    value(v["value"], `${at}.value`, issues);
    if ("valid" in v) interval(v["valid"], `${at}.valid`, issues);
    deps(v["deps"], `${at}.deps`, issues);
  },
  FieldEntry(v, at, issues) {
    if (!keys(v, at, ["field", "value", "deps"], ["valid"], issues)) return;
    check(id("field", v["field"]), at, "field", issues);
    value(v["value"], `${at}.value`, issues);
    if ("valid" in v) interval(v["valid"], `${at}.valid`, issues);
    deps(v["deps"], `${at}.deps`, issues);
  },
  Impact(v, at, issues) {
    const kind = isObject(v) ? v["kind"] : undefined;
    if (kind === "overwritten_segment") {
      // A stretch without a value (a gap filled: `gap`, value null) has no op unless a revoke left
      // it; any other stretch, a value cleared to null among them, names the write that gave it.
      if (!keys(v, at, ["kind", "field", "value", "deps"], ["valid", "op", "gap"], issues)) return;
      // `existence`: undoing a revoke of a whole row of an event table or a table without time,
      // a gap left by that revoke, with no stretch of business time.
      const existence = v["field"] === "existence";
      check(id("field", v["field"]) || existence, at, "field", issues);
      if (existence)
        check(v["gap"] === true && "op" in v && !("valid" in v), at, "existence", issues);
      if ("gap" in v) check(v["gap"] === true && v["value"] === null, at, "gap", issues);
      if ("op" in v) check(int(v["op"]), at, "op", issues);
      check("op" in v || "gap" in v, at, "op", issues);
      value(v["value"], `${at}.value`, issues);
      if ("valid" in v) interval(v["valid"], `${at}.valid`, issues);
      deps(v["deps"], `${at}.deps`, issues);
    } else if (kind === "referencing_row") {
      if (!keys(v, at, ["kind", "table", "field"], ["row", "entity"], issues)) return;
      tableTarget(v, at, issues);
      check(id("field", v["field"]), at, "field", issues);
    } else if (kind === "reverted_write") {
      if (!keys(v, at, ["kind", "op", "deps"], [], issues)) return;
      check(int(v["op"]), at, "op", issues);
      deps(v["deps"], `${at}.deps`, issues);
    } else issues.push(`${at}: kind`);
  },
  ItemMergedTarget(v, at, issues) {
    const req = ["item", "merge_base_op", "origin_event", "ruleset_version", "policy_version"];
    if (!keys(v, at, req, [], issues)) return;
    check(id("item", v["item"]), at, "item", issues);
    check(int(v["merge_base_op"]), at, "merge_base_op", issues);
    check(seq(v["origin_event"]), at, "origin_event", issues);
    versions(v, at, issues);
  },
  ItemRefreshedTarget(v, at, issues) {
    const cause = isObject(v) ? v["cause"] : undefined;
    const byCause: Record<string, { req: string[]; opt: string[] }> = {
      // `other_writer` only on what a write or a resolve writes, never a deletion's (§5.8).
      target_overwritten: { req: ["by_event", "writer_had_read"], opt: ["other_writer"] },
      references_changed: { req: ["by_event", "writer_had_read"], opt: ["other_writer"] },
      matched_changed: { req: ["by_event"], opt: [] },
      entries_changed: { req: ["by_event"], opt: ["other_writer"] },
      entries_deleted: { req: [], opt: ["dropped_candidates", "restored_candidates"] },
      entries_restored: { req: [], opt: ["restored_candidates"] },
    };
    const shape =
      typeof cause === "string" && Object.hasOwn(byCause, cause) ? byCause[cause] : undefined;
    check(shape !== undefined && oneOf(REFRESH_CAUSES, cause), at, "cause", issues);
    if (shape === undefined) return;
    if (!keys(v, at, ["item", "cause", ...shape.req], [...shape.opt, "merge_base_op"], issues))
      return;
    check(id("item", v["item"]), at, "item", issues);
    if ("by_event" in v) check(seq(v["by_event"]), at, "by_event", issues);
    if (cause === "target_overwritten") check(v["writer_had_read"] === false, at, "read", issues);
    if (cause === "references_changed") {
      check(typeof v["writer_had_read"] === "boolean", at, "writer_had_read", issues);
    }
    for (const k of ["dropped_candidates", "restored_candidates"]) {
      if (k in v) {
        const ks = v[k];
        check(Array.isArray(ks) && ks.length > 0 && ks.every(int), at, k, issues);
      }
    }
    if ("merge_base_op" in v) check(int(v["merge_base_op"]), at, "merge_base_op", issues);
    if ("other_writer" in v) check(v["other_writer"] === true, at, "other_writer", issues);
  },
  ItemSupersededTarget(v, at, issues) {
    // `writer_had_read` only with `overwritten`, and not there for a flagged item (§5.8): the
    // event does not tell the item's type, so it may be absent.
    const overwritten = isObject(v) && v["reason"] === "overwritten";
    const opt = overwritten ? ["writer_had_read"] : [];
    if (!keys(v, at, ["item", "reason", "by_event"], opt, issues)) return;
    check(id("item", v["item"]), at, "item", issues);
    check(seq(v["by_event"]), at, "by_event", issues);
    check(oneOf(SUPERSEDED_REASONS, v["reason"]), at, "reason", issues);
    if ("writer_had_read" in v) {
      check(typeof v["writer_had_read"] === "boolean", at, "writer_had_read", issues);
    }
  },
  ItemResolvedTarget(v, at, issues) {
    const take = isObject(v) && v["decision"] === "take_candidate";
    const req = [
      "item",
      "decision",
      "item_op",
      "restore_count",
      "via",
      ...(take ? ["candidate"] : []),
    ];
    if (!keys(v, at, req, [], issues)) return;
    check(id("item", v["item"]), at, "item", issues);
    check(oneOf(EVENT_DECISIONS, v["decision"]), at, "decision", issues);
    check(int(v["item_op"]), at, "item_op", issues);
    check(int(v["restore_count"]), at, "restore_count", issues);
    check(v["via"] === "call", at, "via", issues);
    if (take) check(int(v["candidate"]), at, "candidate", issues);
  },
  Confirmation(v, at, issues) {
    if (!keys(v, at, ["hash"], [], issues)) return;
    check(str(v["hash"]) && isHash(v["hash"]), at, "hash", issues);
  },

  // §5.10 premise.changed: a target whose value changed, the event that changed it, and the
  // declarations that changed state. The three lists are absent when empty, and a block has at
  // least one; a declaration is in one of them once.
  PremiseTarget(v, at, issues) {
    const lists = ["changed", "matched", "repointed"];
    if (!keys(v, at, ["table", "by_event"], ["row", "entity", ...lists], issues)) return;
    tableTarget(v, at, issues);
    check(seq(v["by_event"]), at, "by_event", issues);
    check(
      lists.some((k) => k in v),
      at,
      "none of changed, matched, repointed",
      issues,
    );
    const named: string[] = [];
    for (const k of lists) {
      if (!(k in v)) continue;
      const extra = k === "changed" ? ["reason"] : [];
      list(
        v[k],
        `${at}.${k}`,
        issues,
        (d, dat, dis) => {
          const since = k === "changed" ? ["since"] : k === "repointed" ? ["since", "reason"] : [];
          if (!keys(d, dat, ["op", "i", "j", ...extra], since, dis)) return;
          check(int(d["op"]), dat, "op", dis);
          check(int(d["i"]), dat, "i", dis);
          check(int(d["j"]), dat, "j", dis);
          if (k === "changed" || "reason" in d)
            check(oneOf(PREMISE_REASONS, d["reason"]), dat, "reason", dis);
          if ("since" in d) check(seq(d["since"]), dat, "since", dis);
          if (k === "repointed")
            check("since" in d === "reason" in d, dat, "since and reason together", dis);
          named.push(`${d["op"]}/${d["i"]}/${d["j"]}`);
        },
        true,
      );
    }
    check(new Set(named).size === named.length, at, "a declaration twice", issues);
  },
};

// --- rules between the blocks of one event ----------------------------------------------------

/**
 * A rule between blocks of one event. `paths` holds the present blocks and the removed ones (a
 * removed data block counts as present, §1.1); `blocks` the present ones; `at` the event's `seq`
 * and its operation number (a head's own `seq`), from a header already checked.
 */
export type EventRule = (
  paths: ReadonlySet<string>,
  blocks: Readonly<Record<string, Json>>,
  issues: Issues,
  at: { readonly seq: number; readonly op: number },
) => void;

/** At most this many rows a duplicate match lists (§5.7 `duplicate`, §5.8 `matched/<k>`). */
const MATCHED_MAX = 10;

/**
 * §5.8 `matched/<k>`: from 0 without a gap, at most 10, each row once, none the item's own row.
 * A block cleared by a deletion is still there; its row is not read.
 */
function matchedGroup(
  paths: ReadonlySet<string>,
  blocks: Readonly<Record<string, Json>>,
  own: Json,
  issues: Issues,
): void {
  const at = [...paths].flatMap((p) => /^matched\/(\d+)$/.exec(p)?.slice(1).map(Number) ?? []);
  noHoles(at, "matched", issues);
  check(at.length <= MATCHED_MAX, "matched", "more than 10 rows", issues);
  const rows = at.flatMap((k) => {
    const b = blocks[`matched/${k}`];
    return isObject(b) && str(b["row"]) ? [b["row"]] : [];
  });
  check(new Set(rows).size === rows.length, "matched", "a row twice", issues);
  check(
    own === undefined || !rows.includes(own as string),
    "matched",
    "the item's own row",
    issues,
  );
}

/** Indices `0 .. n-1` with none missing (§3.1 `<n>`): the indices present, sorted. */
export function noHoles(present: readonly number[], where: string, issues: Issues): void {
  const sorted = [...new Set(present)].sort((a, b) => a - b);
  check(
    sorted.every((n, k) => n === k),
    where,
    "indices not from 0 without a gap",
    issues,
  );
}

/** §5.1: at most one of `request_key` and `idempotency`. */
export const oneRequestId: EventRule = (paths, _, issues) => {
  check(
    !(paths.has("request_key") && paths.has("idempotency")),
    "event",
    "request_key and idempotency",
    issues,
  );
};

const TEXT_KINDS = ["user_message", "agent_note", "tool_result"];

/** §5.7: how an op's premise blocks go together (see `write.head` below). */
const premises: EventRule = (paths, blocks, issues, at) => {
  const declared = new Set<string>();
  const indices = new Map<string, number[]>();
  // An op's declarations, by target: one item has one declaration in force for one target, so an op
  // declaring two on one target would lose one (02-integrity «The premises of a write»). The blocks hold the
  // targets as resolved IDs.
  const targets = new Map<string, string>();
  // In op and declaration order, numerically ("premises/2" before "premises/10").
  const num = (p: string) => (p.match(/\d+/g) ?? []).map(Number);
  const order = [...paths].sort((x, y) => {
    const [a, b] = [num(x), num(y)];
    for (let k = 0; k < Math.min(a.length, b.length); k++)
      if (a[k] !== b[k]) return (a[k] as number) - (b[k] as number);
    return a.length - b.length || (x < y ? -1 : x > y ? 1 : 0);
  });
  for (const p of order) {
    const decl = /^ops\/(\d+)\/premises\/(\d+)$/.exec(p);
    if (decl !== null) {
      const i = decl[1] as string;
      declared.add(i);
      indices.set(i, [...(indices.get(i) ?? []), Number(decl[2])]);
      const b = blocks[p];
      const op = blocks[`ops/${i}/target`];
      if (isObject(b)) {
        const t = `${i}:${String(b["table"])}/${String(b["row"] ?? b["entity"])}`;
        const first = targets.get(t);
        check(first === undefined, p, `the target of ${first ?? ""} again`, issues);
        if (first === undefined) targets.set(t, p);
        // Not the op's own target (02-integrity «What it can point to»: premise_self); both are resolved IDs.
        if (isObject(op))
          check(
            !(
              b["table"] === op["table"] &&
              (b["row"] ?? b["entity"]) === (op["row"] ?? op["entity"])
            ),
            p,
            "the op's own target",
            issues,
          );
        // The version seen: this operation's own for a row created in this request; otherwise an
        // operation. Whether the position it reads is before this operation goes by the restore
        // point (04-contract §15: a ver given before a restore is recorded as given, and may be past
        // this log's end), which this event does not carry: apply keeps it (apply/premises.ts). A
        // premise changed when written changed by this operation at the latest.
        const ver = b["ver"];
        if (isObject(ver) && int(ver["op"])) {
          const seen = ver["op"] as number;
          check(
            ver["basis"] === "same_request" ? seen === at.op : seen >= 1,
            p,
            ver["basis"] === "same_request"
              ? "a version of this request not this operation"
              : "a version seen not an operation",
            issues,
          );
        }
        if (int(b["since"]))
          check((b["since"] as number) <= at.op, p, "since after this operation", issues);
      }
      const range = isObject(b) ? b["range"] : undefined;
      const timed = range === "row_time" || range === "given";
      const valid = `ops/${decl[1]}/premise_valid/${decl[2]}`;
      if (range !== undefined)
        check(
          paths.has(valid) === timed,
          p,
          timed ? "premise_valid required" : "premise_valid only with row_time or given",
          issues,
        );
    }
    const valid = /^ops\/(\d+)\/premise_valid\/(\d+)$/.exec(p);
    if (valid !== null)
      check(paths.has(`ops/${valid[1]}/premises/${valid[2]}`), p, "no such premise", issues);
  }
  for (const [i, js] of indices) noHoles(js, `ops/${i}/premises`, issues);
  for (const p of paths) {
    const op = /^ops\/(\d+)\/(premise_covers|premises_cleared|premises\/\d+)$/.exec(p);
    if (op === null) continue;
    const i = op[1] as string;
    const target = blocks[`ops/${i}/target`];
    const intent = isObject(target) ? target["intent"] : undefined;
    // An op with premise blocks has its target; premises are not taken on a revoke or a revert
    // (09 §5.7), and a clearing is an `update` (02-integrity «Which ops can carry it»).
    check(paths.has(`ops/${i}/target`), p, "no ops target for it", issues);
    // An op by external key takes no premises, nor a clearing (02-integrity «Which ops can carry it»).
    if (op[2] !== "premise_covers")
      check(
        !(isObject(target) && target["by_external_key"] === true),
        p,
        "premises on a write by external key",
        issues,
      );
    if (op[2] === "premises_cleared") {
      check(!paths.has(`ops/${i}/revert`), p, "premises with revert", issues);
      check(!declared.has(i), p, "premises with premises_cleared", issues);
      if (intent !== undefined) check(intent === "update", p, "a clearing not an update", issues);
    } else if (op[2] === "premise_covers") {
      check(
        declared.has(i) || paths.has(`ops/${i}/premises_cleared`),
        p,
        "premise_covers without premises",
        issues,
      );
    } else {
      check(intent !== "revoke", p, "premises on a revoke", issues);
      check(!paths.has(`ops/${i}/revert`), p, "premises with revert", issues);
    }
  }
};

/**
 * §5.7 an op by external key (`by_external_key`) and its sync baseline: creating its row, it has no
 * `ver` and no `ops/<i>/baseline`; hitting an existing row, its `ver` has the basis `external_key`
 * and the op has `ops/<i>/baseline`, and only such an op has either. `ver.op` is the earliest
 * baseline position; every position is earlier than this operation (a log position, not a token:
 * not converted by a restore point; no lower bound is checked here: a position may be as early as
 * the operation the row got its key in); the fields with a position are exactly those the op gives
 * a value (`set/<field>`): a field hitting a row always has a position, and a no-op field (judged
 * against its baseline value) leaves no value and needs none.
 */
const baselines: EventRule = (paths, blocks, issues, at) => {
  for (const p of paths) {
    const m = /^ops\/(\d+)\/(target|baseline)$/.exec(p);
    if (m === null) continue;
    const i = m[1] as string;
    const target = blocks[`ops/${i}/target`];
    if (m[2] === "baseline") {
      check(paths.has(`ops/${i}/target`), p, "no ops target for it", issues);
      continue;
    }
    if (!isObject(target)) continue;
    const byKey = target["by_external_key"] === true;
    const created = target["created"] === true;
    const ver = target["ver"];
    const basis = isObject(ver) ? ver["basis"] : undefined;
    const based = paths.has(`ops/${i}/baseline`);
    // A write by key gives values in `set`, judged three ways: never a revert (04-contract §5.1).
    if (byKey) check(!paths.has(`ops/${i}/revert`), p, "revert on a write by external key", issues);
    if (byKey && created) check(!("ver" in target), p, "ver on a creation by external key", issues);
    if (byKey && !created)
      check(basis === "external_key", p, "a write by external key without its basis", issues);
    if (basis === "external_key") check(!created, p, "external_key basis on a creation", issues);
    check(
      based === (basis === "external_key"),
      p,
      based ? "baseline without the external_key basis" : "external_key basis without baseline",
      issues,
    );
    const b = blocks[`ops/${i}/baseline`];
    if (!based || !isObject(b) || !isObject(ver)) continue;
    const at_ = `ops/${i}/baseline`;
    const positions = Object.values(b).filter((x): x is number => int(x) && x >= 1);
    if (positions.length > 0)
      check(ver["op"] === Math.min(...positions), p, "ver.op not the earliest baseline", issues);
    for (const [f, n] of Object.entries(b)) {
      if (int(n)) check(n < at.op, at_, `baseline of ${f} not before this operation`, issues);
      check(
        paths.has(`ops/${i}/set/${f}`),
        at_,
        `baseline on ${f}, a field the op does not set`,
        issues,
      );
    }
    const prefix = `ops/${i}/set/`;
    for (const q of paths)
      if (q.startsWith(prefix))
        check(
          Object.hasOwn(b, q.slice(prefix.length)),
          q,
          "a field set without its baseline",
          issues,
        );
  }
};

/** The `impact/<k>` paths whose segment is the `existence` gap (§5.8). */
function existenceImpacts(blocks: Readonly<Record<string, Json>>): string[] {
  return Object.entries(blocks)
    .filter(([k, b]) => k.startsWith("impact/") && isObject(b) && b["field"] === "existence")
    .map(([k]) => k);
}

/** The intents a write made on a page may have: an undo or a revoke of it is an `api_call`. */
const PAGE_INTENTS = ["insert", "update", "correct"] as const;

/**
 * §5.6: the `request` of a `page_action`, one part of an op: what says which row it is on, and the
 * fields of this part only. Nothing else, unlike an `api_call`'s: a key added later belongs to one
 * of the two parts, and needs a new `v`.
 */
function pageRequest(v: Json, at: string, issues: Issues): void {
  if (!isObject(v)) return; // Said by its shape.
  if (!keys(v, at, ["intent", "table"], ["row", "entity", "ver", "set", "noop"], issues)) return;
  check(oneOf(PAGE_INTENTS, v["intent"]), at, "intent", issues);
  check(str(v["table"]) && v["table"] !== "", at, "table", issues);
  if ("ver" in v) check(str(v["ver"]) && v["ver"] !== "", at, "ver", issues);
  if ("row" in v) check(id("row", v["row"]), at, "row", issues);
  if ("entity" in v) check(id("entity", v["entity"]), at, "entity", issues);
  check(!("row" in v && "entity" in v), at, "not both row and entity", issues);
  const set = v["set"];
  const noop = v["noop"];
  if ("set" in v) check(isObject(set), at, "set", issues);
  if ("noop" in v)
    check(
      Array.isArray(noop) &&
        noop.length > 0 &&
        noop.every(str) &&
        new Set(noop).size === noop.length &&
        !(isObject(set) && noop.some((f) => Object.hasOwn(set, f as string))),
      at,
      "noop",
      issues,
    );
  check(
    (isObject(set) && Object.keys(set).length > 0) || "noop" in v,
    at,
    "no field in set or noop",
    issues,
  );
}

/**
 * §5.7 `ops/<i>/op_sources`, `ops/<i>/valid_sources`: the older sources an op without a base write
 * cites. Each is earlier than the head; the interval's are among the op's; the op has a target.
 * `ops/<i>/valid` is not asked for: a deletion may have cleared it.
 */
const citations: EventRule = (paths, blocks, issues, at) => {
  for (const p of paths) {
    const m = /^(ops\/\d+)\/(op_sources|valid_sources)$/.exec(p);
    if (m === null) continue;
    const list = blocks[p];
    if (!Array.isArray(list)) continue;
    if (m[2] === "op_sources") {
      check(paths.has(`${m[1]}/target`), p, "no such op", issues);
      check(
        list.every((s) => typeof s === "number" && s < at.seq),
        p,
        "a source not before the write",
        issues,
      );
      continue;
    }
    const all = blocks[`${m[1]}/op_sources`];
    check(
      Array.isArray(all) && list.every((s) => all.includes(s)),
      p,
      "a source not in op_sources",
      issues,
    );
  }
};

export const WRITE_EVENT_RULES: Readonly<Record<string, EventRule>> = {
  // §5.7: an emptied partition has no result, so neither a key nor a checksum; a partition with a
  // row has the checksum of its result.
  "write.derived"(paths, blocks, issues) {
    const t = blocks["target"];
    const emptied = isObject(t) ? t["emptied"] : undefined;
    if (emptied === true) {
      check(!paths.has("key"), "key", "not with emptied", issues);
      check(!paths.has("checksum"), "checksum", "not with emptied", issues);
    } else if (emptied === false) {
      check(paths.has("checksum"), "checksum", "required unless emptied", issues);
    }
  },
  // §5.6: exactly one of `text`, `file`, `request`, each with its kinds.
  "source.recorded"(paths, blocks, issues) {
    const content = ["text", "file", "request"].filter((p) => paths.has(p));
    check(content.length === 1, "event", "exactly one of text, file, request", issues);
    const t = blocks["target"];
    const kind = isObject(t) ? t["kind"] : undefined;
    if (paths.has("text")) check(oneOf(TEXT_KINDS, kind), "text", "kind", issues);
    if (paths.has("file")) check(kind === "file_ref", "file", "kind", issues);
    if (paths.has("request"))
      check(kind === "api_call" || kind === "page_action", "request", "kind", issues);
    if (kind === "page_action" && "request" in blocks)
      pageRequest(blocks["request"] as Json, "request", issues);
  },
  // §5.7: the ops of the request are 0 .. op_count − 1. A declaration's business time is there
  // exactly when its range is `row_time` or `given`; an op that clears has no declarations, and
  // only an op with declarations or a clearing one covers further items.
  "write.head"(paths, blocks, issues, at) {
    oneRequestId(paths, blocks, issues, at);
    premises(paths, blocks, issues, at);
    baselines(paths, blocks, issues, at);
    citations(paths, blocks, issues, at);
    const r = blocks["request"];
    const count = isObject(r) && int(r["op_count"]) ? r["op_count"] : undefined;
    if (count === undefined) return;
    for (const p of paths) {
      const m = /^ops\/(\d+)\//.exec(p);
      if (m !== null) check(Number(m[1]) < count, p, "op index not below op_count", issues);
    }
  },
  // §5.7: a value item has its sources, a `no_value` or `uncovered` item none; spans and literal
  // checks belong to an item; an existence item has a span exactly when its scope is `interval`;
  // a write is a revert or a take, not both.
  "write.base"(paths, blocks, issues) {
    // §5.7 `duplicate`: a new row matched other rows, never itself, and only a row (event and
    // timeless tables declare duplicate keys, state tables do not).
    const dup = blocks["duplicate"];
    const own = blocks["target"];
    if (paths.has("duplicate") && isObject(own)) {
      check("row" in own, "duplicate", "only on a row", issues);
      if (isObject(dup) && Array.isArray(dup["matched"]))
        check(!dup["matched"].includes(own["row"] as Json), "duplicate", "the row itself", issues);
    }
    for (const p of paths) {
      const field = /^(sources|span|literal)\/(f\d+\/\d+)$/.exec(p);
      if (field !== null) {
        check(paths.has(`fields/${field[2]}`), p, "no such item", issues);
      }
      const item = /^fields\/(f\d+\/\d+)$/.exec(p);
      if (item !== null && p in blocks) {
        const v = blocks[p];
        const valued = isObject(v) && "value" in v;
        const hasSources = paths.has(`sources/${item[1]}`);
        check(
          valued === hasSources,
          p,
          valued ? "sources required" : "sources only on a value",
          issues,
        );
      }
      const ex = /^existence\/(\d+)$/.exec(p);
      if (ex !== null) {
        const v = blocks[p];
        const interval = isObject(v) && v["scope"] === "interval";
        const hasSpan = paths.has(`span/existence/${ex[1]}`);
        check(
          interval === hasSpan,
          p,
          interval ? "span required" : "no span with scope whole",
          issues,
        );
      }
      const exSpan = /^span\/existence\/(\d+)$/.exec(p);
      if (exSpan !== null) check(paths.has(`existence/${exSpan[1]}`), p, "no such item", issues);
    }
    check(!(paths.has("revert") && paths.has("take")), "event", "revert and take", issues);
    // take.filled is a state table's (§5.8): the target names an entity.
    const take = blocks["take"];
    const target = blocks["target"];
    check(
      !(isObject(take) && "filled" in take) || (isObject(target) && "entity" in target),
      "take",
      "filled only on a state table",
      issues,
    );
  },
  // §5.8: a schema change item has no candidates. A flagged item lists the rows it matched
  // (`matched/<k>`) and nothing else; no other item has them.
  "item.created"(paths, blocks, issues) {
    const t = blocks["target"];
    // The `existence` gap is only an awaiting item's undo of a revoke of a whole row of an event
    // or timeless table (§5.8); a state table's entity gets per-field gaps with `valid` instead.
    const awaitingRow = isObject(t) && t["type"] === "awaiting_confirmation" && "row" in t;
    for (const p of existenceImpacts(blocks))
      check(awaitingRow, p, "existence only on an awaiting item on a row", issues);
    const flagged = isObject(t) && t["type"] === "flagged";
    const matched = [...paths].filter((p) => p.startsWith("matched/"));
    if (!flagged) check(matched.length === 0, "event", "matched on an item not flagged", issues);
    else {
      check(paths.has("matched/0"), "event", "a flagged item without matched", issues);
      matchedGroup(paths, blocks, isObject(t) ? t["row"] : undefined, issues);
      const other = [...paths].filter((p) => p !== "target" && !p.startsWith("matched/"));
      check(other.length === 0, "event", `${other.join(", ")} on a flagged item`, issues);
    }
    if (isObject(t) && t["type"] === "schema_change") {
      check(
        ![...paths].some((p) => p.startsWith("candidates/")),
        "event",
        "candidates on a schema change",
        issues,
      );
    }
  },
  // §5.8: `matched/<k>` is given whole (as `current`), so a refresh that changes which rows a
  // flagged item lists, or the contributions they rest on, gives all of them. A matched_changed
  // refresh is a flagged item's: it gives the rows still matching (none left would supersede it)
  // and nothing else.
  // §5.8: `item.merged` only extends a conflict item, which never has the `existence` gap; an
  // older kernel refuses that shape, and `item.merged` stays at v = 1 (§1.6).
  "item.merged"(_paths, blocks, issues) {
    for (const p of existenceImpacts(blocks)) check(false, p, "existence on item.merged", issues);
  },
  "item.refreshed"(paths, blocks, issues) {
    const t = blocks["target"];
    const matched = [...paths].filter((p) => p.startsWith("matched/"));
    if (matched.length > 0) matchedGroup(paths, blocks, undefined, issues);
    if (isObject(t) && t["cause"] === "matched_changed") {
      check(paths.has("matched/0"), "event", "matched_changed without matched", issues);
      const other = [...paths].filter((p) => p !== "target" && !p.startsWith("matched/"));
      check(
        other.length === 0,
        "event",
        `${other.join(", ")} on a matched_changed refresh`,
        issues,
      );
    } else if (matched.length > 0) {
      // entries_changed: a flagged item's rows all still matching, the values now given by other
      // contributions (their `deps`), given whole again.
      check(
        isObject(t) &&
          (t["cause"] === "entries_changed" ||
            t["cause"] === "entries_deleted" ||
            t["cause"] === "entries_restored"),
        "event",
        "matched only with matched_changed, entries_changed, entries_deleted or entries_restored",
        issues,
      );
    }
  },
  "item.resolved": oneRequestId,
  // §5.10: one block per target, from 0 without a gap, and at least one (the event is there only
  // on a change); a declaration changes state in one block; the declarations it names and the
  // event that changed the target are before this event, in this operation at the latest.
  "premise.changed"(paths, blocks, issues, at) {
    check(paths.has("targets/0"), "event", "no target", issues);
    noHoles(
      [...paths].flatMap((p) => /^targets\/(\d+)$/.exec(p)?.slice(1).map(Number) ?? []),
      "targets",
      issues,
    );
    const seen = new Set<string>();
    const decls = new Map<string, string>();
    for (const p of [...paths].sort()) {
      const b = blocks[p];
      if (!isObject(b)) continue;
      const t = `${b["table"]}/${b["row"] ?? b["entity"]}`;
      check(!seen.has(t), p, "a target twice", issues);
      seen.add(t);
      // An event of this operation, before this one (§5.10).
      if (int(b["by_event"])) {
        const by = b["by_event"] as number;
        check(by < at.seq, p, "by_event not before this event", issues);
        check(by >= at.op, p, "by_event not of this operation", issues);
      }
      for (const k of ["changed", "matched", "repointed"]) {
        const list = b[k];
        if (!Array.isArray(list)) continue;
        for (const d of list) {
          if (!isObject(d)) continue;
          if (int(d["op"])) {
            check((d["op"] as number) <= at.op, p, "a declaration after this operation", issues);
            check((d["op"] as number) >= 1, p, "a declaration of no operation", issues);
          }
          if (int(d["since"]))
            check((d["since"] as number) < at.op, p, "since not before this operation", issues);
          const id = `${String(d["op"])}/${String(d["i"])}/${String(d["j"])}`;
          const first = decls.get(id);
          check(
            first === undefined || first === p,
            p,
            `a declaration of ${first ?? ""} again`,
            issues,
          );
          if (first === undefined) decls.set(id, p);
        }
      }
    }
  },
};
