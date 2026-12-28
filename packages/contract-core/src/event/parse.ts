// Strict parsing of a stored event (docs/zh-CN/spec/09-event-format.md §1.6, §2.1, §3.1, §5).
//
// `apply` parses strictly: at a known `v`, the header fields, the paths, the keys inside blocks and
// the enum values form a closed set, and anything outside it makes the event invalid — it may
// change the event's meaning, so it is never skipped. This module checks shapes only (keys,
// paths, enums, required fields). Whether the kernel knows a version string recorded inside a
// block (ruleset, checker, compiler) is the kernel's check, not a shape.
//
// Every shape of the vocabulary has a checker (parse.test.ts holds it to that). One added to the
// vocabulary without one is reported as an issue: the event is not `ok`, and the caller stops.

import { check, type Issues, isObject, type Json, keys, type ShapeChecker, str } from "./check.ts";
import { compiledEventVersion } from "./compiled.ts";
import {
  EVENT_TYPES,
  type EventType,
  MEMBER_SCOPE_SETS,
  PENDING_DELETIONS_MODES,
  PRINCIPAL_VIAS,
  SCOPES,
  TRIGGERS,
} from "./enums.ts";
import {
  EVENT_FORMAT,
  FORMAT_VERSIONS,
  HEADER_FIELDS,
  HEADER_RULES,
  type HeaderField,
  type HeaderRule,
  VERSIONED_HEADER_RULES,
} from "./header.ts";
import {
  DELETION_EVENT_RULES,
  DELETION_SHAPES,
  deletionEventVersion,
  wholeSlotTarget,
} from "./shapes-deletion.ts";
import { SCHEMA_EVENT_RULES, SCHEMA_SHAPES } from "./shapes-schema.ts";
import { WRITE_EVENT_RULES, WRITE_SHAPES } from "./shapes-write.ts";
import { isEventInteger, isHash, isId, isInstant } from "./values.ts";
import { matchPath, VOCABULARY, type VocabularyEntry } from "./vocabulary.ts";

export type ParseResult =
  | { readonly ok: true; readonly type: EventType }
  /** Not a valid event: the reasons, by position (`header.<field>` or a block path). */
  | { readonly ok: false; readonly kind: "invalid"; readonly issues: readonly string[] }
  /**
   * An event a newer kernel wrote (§1.6): a known type at a format version newer than this one
   * knows, or an unknown type at a `v` above the highest event format version (§1.7). Nothing else
   * of it is checked, since that version's shapes are not known here.
   */
  | { readonly ok: false; readonly kind: "unknown_version"; readonly issues: readonly string[] };
/** Valid as far as checked, but a block's shape has no checker yet. */

// --- block shapes (§5.1–§5.3) ------------------------------------------------------------------

/**
 * §5.3 `scopes` and `slots` of a principal block: known scopes, including saveslot.read, unique, in
 * the order SCOPES lists them; slot IDs ascending, unique, non-empty, absent meaning all slots.
 */
function grantChecks(
  v: { readonly [k: string]: Json },
  at: string,
  issues: Issues,
  emptySlots = false,
): void {
  // Known scopes, including saveslot.read, unique, in the order SCOPES lists them.
  const scopes = v["scopes"];
  const order = (s: Json) => (SCOPES as readonly Json[]).indexOf(s);
  check(
    Array.isArray(scopes) &&
      scopes.includes("saveslot.read") &&
      scopes.every((s, i) => order(s) >= 0 && (i === 0 || order(scopes[i - 1]) < order(s))),
    at,
    "scopes",
    issues,
  );
  slotRangeChecks(v, at, issues, emptySlots);
}

/** §5.3: a member's `scopes`, one of its two sets, and its slot range as a connection's. */
function memberGrantChecks(
  v: { readonly [k: string]: Json },
  at: string,
  issues: Issues,
  emptySlots = false,
): void {
  const scopes = v["scopes"];
  check(
    Array.isArray(scopes) &&
      MEMBER_SCOPE_SETS.some(
        (set) => set.length === scopes.length && set.every((s, i) => scopes[i] === s),
      ),
    at,
    "scopes",
    issues,
  );
  slotRangeChecks(v, at, issues, emptySlots);
}

function slotRangeChecks(
  v: { readonly [k: string]: Json },
  at: string,
  issues: Issues,
  emptySlots: boolean,
): void {
  if ("slots" in v) {
    // Slot IDs, ascending, unique, non-empty (empty only where the caller allows it); absent = all
    // slots.
    const slots = v["slots"];
    check(
      Array.isArray(slots) &&
        (emptySlots || slots.length > 0) &&
        slots.every(
          (s, i) => str(s) && isId("slot", s) && (i === 0 || (slots[i - 1] as string) < s),
        ),
      at,
      "slots",
      issues,
    );
  }
}

const isMemberId = (v: Json | undefined): boolean => typeof v === "string" && isId("member", v);

const SHAPES: Partial<Record<string, ShapeChecker>> = {
  // §5.2 tenant.genesis
  GenesisTenant(v, at, issues) {
    if (!keys(v, at, ["tenant_id", "storage_format", "event_format"], [], issues)) return;
    check(str(v["tenant_id"]) && isId("tenant", v["tenant_id"]), at, "tenant_id", issues);
    check(isEventInteger(v["storage_format"]), at, "storage_format", issues);
    check(v["event_format"] === 1, at, "event_format", issues);
  },
  // §5.2 tenant.imported: the target tenant and the one the export came from, and the manifest's
  // export time and mode (the first segment's).
  ImportedTenant(v, at, issues) {
    if (
      !keys(
        v,
        at,
        ["tenant_id", "previous_tenant_id", "storage_format", "event_format"],
        [],
        issues,
      )
    ) {
      return;
    }
    check(str(v["tenant_id"]) && isId("tenant", v["tenant_id"]), at, "tenant_id", issues);
    check(
      str(v["previous_tenant_id"]) && isId("tenant", v["previous_tenant_id"]),
      at,
      "previous_tenant_id",
      issues,
    );
    check(isEventInteger(v["storage_format"]), at, "storage_format", issues);
    check(v["event_format"] === 1, at, "event_format", issues);
  },
  ImportedExport(v, at, issues) {
    if (!keys(v, at, ["exported_at", "pending_deletions"], [], issues)) return;
    check(str(v["exported_at"]) && isInstant(v["exported_at"]), at, "exported_at", issues);
    check(
      (PENDING_DELETIONS_MODES as readonly Json[]).includes(v["pending_deletions"]),
      at,
      "pending_deletions",
      issues,
    );
  },
  UserPrincipal(v, at, issues) {
    if (!keys(v, at, ["principal", "kind"], [], issues)) return;
    check(str(v["principal"]) && isId("user", v["principal"]), at, "principal", issues);
    check(v["kind"] === "user", at, "kind", issues);
  },
  SystemPrincipal(v, at, issues) {
    if (!keys(v, at, ["principal", "kind"], [], issues)) return;
    check(v["principal"] === "system", at, "principal", issues);
    check(v["kind"] === "system", at, "kind", issues);
  },
  // §5.1 ctx of principal.* (no slot: no today, no policy_version)
  PrincipalCtx(v, at, issues) {
    if (!keys(v, at, ["now", "ruleset_version"], [], issues)) return;
    check(str(v["now"]) && isInstant(v["now"]), at, "now", issues);
    check(isEventInteger(v["ruleset_version"]), at, "ruleset_version", issues);
  },
  // §5.3
  RegisteredPrincipal(v, at, issues) {
    if (isObject(v) && v["kind"] === "member") {
      if (!keys(v, at, ["principal", "kind", "scopes"], ["slots"], issues)) return;
      check(isMemberId(v["principal"]), at, "principal", issues);
      memberGrantChecks(v, at, issues);
      return;
    }
    if (!keys(v, at, ["principal", "kind", "scopes", "via"], ["slots", "client"], issues)) return;
    check(str(v["principal"]) && isId("connection", v["principal"]), at, "principal", issues);
    check(v["kind"] === "connection", at, "kind", issues);
    grantChecks(v, at, issues);
    const via = v["via"];
    check((PRINCIPAL_VIAS as readonly Json[]).includes(via), at, "via", issues);
    // `client` is present exactly when `via` is `oauth`.
    if (via === "oauth") check(str(v["client"]), at, "client required with via oauth", issues);
    else check(!("client" in v), at, "client only with via oauth", issues);
  },
  ScopeChangedPrincipal(v, at, issues) {
    if (!keys(v, at, ["principal", "scopes"], ["slots"], issues)) return;
    // An empty range only by `system` with `trigger: "restore"`, checked with the header below.
    if (isMemberId(v["principal"])) {
      memberGrantChecks(v, at, issues, true);
      return;
    }
    check(str(v["principal"]) && isId("connection", v["principal"]), at, "principal", issues);
    grantChecks(v, at, issues, true);
  },
  PrincipalRef(v, at, issues) {
    if (!keys(v, at, ["principal"], [], issues)) return;
    const p = v["principal"];
    check(isMemberId(p) || (str(p) && isId("connection", p)), at, "principal", issues);
  },
  PrincipalName(v, at, issues) {
    if (!keys(v, at, ["name"], [], issues)) return;
    check(str(v["name"]), at, "name", issues);
  },
  // §5.4 slot.removed: the slot's ID and its version then; the name a data block.
  SlotRemovedTarget(v, at, issues) {
    if (!keys(v, at, ["slot_id", "sv"], [], issues)) return;
    check(str(v["slot_id"]) && isId("slot", v["slot_id"]), at, "slot_id", issues);
    check(isEventInteger(v["sv"]) && (v["sv"] as number) >= 1, at, "sv", issues);
  },
  SlotName(v, at, issues) {
    if (!keys(v, at, ["name"], [], issues)) return;
    check(str(v["name"]), at, "name", issues);
  },
  // §5.4, §5.5, §7
  ...SCHEMA_SHAPES,
  // §5.6–§5.8
  ...WRITE_SHAPES,
  // §5.9
  ...DELETION_SHAPES,
};

const EVENT_RULES = { ...SCHEMA_EVENT_RULES, ...WRITE_EVENT_RULES, ...DELETION_EVENT_RULES };

/** The block shapes this module checks so far. */
export const CHECKED_SHAPES: readonly string[] = Object.keys(SHAPES);

// --- header (§2.1, §4.1) -------------------------------------------------------------------------

/**
 * Whether `h` is an event header of the format: its fields and their types (§2.1), the rules of its
 * type (§4.1). Says no more than that: the issues name the header's keys, and a reader of outside
 * input (an import) must not echo them.
 */
export function isEventHeader(h: unknown): boolean {
  return headerCheck(h) === "ok";
}

/**
 * Like {@link isEventHeader}, telling apart a header a newer kernel wrote (§1.6, `unknown_version`:
 * see {@link parseEvent}) from one not of the format in another way (`invalid`).
 */
export function headerCheck(h: unknown): "ok" | "unknown_version" | "invalid" {
  if (newerVersion(h as Json)) return "unknown_version";
  const issues: string[] = [];
  return parseHeader(h as Json, issues) !== undefined && issues.length === 0 ? "ok" : "invalid";
}

/**
 * Whether `h` is the header of an event a newer kernel wrote (§1.6 "Which of the two it stopped on"):
 * a known type at a `v` above every format version this format lists for it (FORMAT_VERSIONS), or
 * a `type` that is a string this format does not know at a `v` above the highest event format
 * version (§1.7, EVENT_FORMAT). Only `type` and `v` are looked at: a newer version may have added
 * optional header fields. A `v` that is no integer, below the type's first version, or for an
 * unknown type not above the highest event format version, is a malformed header, not a newer one.
 */
function newerVersion(h: Json): boolean {
  if (!isObject(h)) return false;
  const t = h["type"];
  const v = h["v"];
  if (!isEventInteger(v)) return false;
  if ((EVENT_TYPES as readonly Json[]).includes(t))
    return (v as number) > Math.max(...FORMAT_VERSIONS[t as EventType]);
  return typeof t === "string" && (v as number) > EVENT_FORMAT;
}

function parseHeader(h: Json, issues: Issues): EventType | undefined {
  if (!isObject(h)) {
    issues.push("header: not an object");
    return undefined;
  }
  for (const k of Object.keys(h)) {
    if (!(HEADER_FIELDS as readonly string[]).includes(k))
      issues.push(`header: unknown field ${k}`);
  }
  const type = h["type"];
  if (!(EVENT_TYPES as readonly Json[]).includes(type)) {
    issues.push("header.type: unknown event type");
    return undefined;
  }
  const t = type as EventType;
  // The type's format versions (§1.6, FORMAT_VERSIONS); any other v stops apply, it is not read as
  // a version it is not.
  const v = h["v"];
  const known = typeof v === "number" && FORMAT_VERSIONS[t as EventType].includes(v);
  check(known, "header.v", "unknown format version", issues);
  check(isEventInteger(h["seq"]) && (h["seq"] as number) >= 1, "header.seq", "not a seq", issues);
  check(str(h["at"]) && isInstant(h["at"]), "header.at", "not an instant", issues);
  check(str(h["prev_hash"]) && isHash(h["prev_hash"]), "header.prev_hash", "not a hash", issues);
  const actor = h["actor"];
  const isUser = str(actor) && isId("user", actor);
  const isCaller = isUser || (str(actor) && isId("connection", actor));
  const isMember = str(actor) && isId("member", actor);
  check(isCaller || isMember || actor === "system", "header.actor", "not a principal", issues);

  const rules: HeaderRule =
    (known ? VERSIONED_HEADER_RULES[t]?.[v as number] : undefined) ?? HEADER_RULES[t];
  const member = "op" in h;
  if (member) check(isEventInteger(h["op"]), "header.op", "not an operation number", issues);
  if (rules.head === "head") check(!member, "header.op", "on a head event", issues);
  if (rules.head === "member") check(member, "header.op", "missing on a member event", issues);
  if (!member) {
    // Head event: who may be its actor, and `trigger` exactly on head events by system.
    const actorRule = rules.head === "either" ? "system" : rules.actor;
    const allowed =
      actorRule === "user"
        ? isUser
        : actorRule === "user_or_member"
          ? isUser || isMember
          : actorRule === "caller"
            ? isCaller
            : actorRule === "system"
              ? actor === "system"
              : actorRule === "user_or_system"
                ? isUser || actor === "system"
                : actorRule === "caller_or_system"
                  ? isCaller || actor === "system"
                  : true;
    check(allowed, "header.actor", "not allowed for this type", issues);
    if (actor === "system") {
      check(
        (rules.triggers as readonly Json[]).includes(h["trigger"]),
        "header.trigger",
        "missing or not allowed",
        issues,
      );
    } else check(!("trigger" in h), "header.trigger", "only on head events by system", issues);
  } else check(!("trigger" in h), "header.trigger", "on a member event", issues);
  if ("trigger" in h) {
    check(
      (TRIGGERS as readonly Json[]).includes(h["trigger"]),
      "header.trigger",
      "unknown",
      issues,
    );
  }
  if (rules.slot)
    check(str(h["slot"]) && isId("slot", h["slot"]), "header.slot", "required", issues);
  else check(!("slot" in h), "header.slot", "not allowed", issues);

  const extra = rules.extra as readonly HeaderField[];
  for (const f of [
    "node_id",
    "restore_id",
    "restore_count",
    "restored_to",
    "high_water",
    "imported_upto",
  ] as const) {
    if (extra.includes(f) !== f in h) {
      issues.push(`header.${f}: ${f in h ? "not allowed" : "required"}`);
      continue;
    }
    if (!(f in h)) continue;
    const v = h[f];
    if (f === "node_id") check(str(v) && isId("node", v), `header.${f}`, "malformed", issues);
    else if (f === "restore_id")
      check(str(v) && isId("restore", v), `header.${f}`, "malformed", issues);
    else check(isEventInteger(v), `header.${f}`, "not an event integer", issues);
  }
  return t;
}

/**
 * Parses an event strictly. `blocks` maps each present block's path to its value; `removed` lists
 * the paths of blocks a tombstone cleared (they count as present for "required", and have no
 * shape to check). Only data blocks can be removed, and a removed path cannot also be present.
 */
export function parseEvent(
  header: Json,
  blocks: Readonly<Record<string, Json>>,
  removed: Iterable<string> = [],
): ParseResult {
  if (newerVersion(header)) {
    return { ok: false, kind: "unknown_version", issues: ["header.v: newer than this format"] };
  }
  const issues: Issues = [];
  const type = parseHeader(header, issues);
  if (type === undefined) return { ok: false, kind: "invalid", issues };
  const removedSet = new Set(removed);
  for (const path of removedSet) {
    const entry = matchPath(type, path);
    if (entry === undefined) issues.push(`${path}: not in the vocabulary of ${type}`);
    // A tombstone clears data blocks only (§1.1).
    else if (entry.kind !== "data") issues.push(`${path}: removed, but not a data block`);
    if (path in blocks) issues.push(`${path}: both present and removed`);
  }
  for (const path of Object.keys(blocks)) {
    const entry = matchPath(type, path);
    if (entry === undefined) {
      issues.push(`${path}: not in the vocabulary of ${type}`);
      continue;
    }
    const checker = SHAPES[entry.shape];
    if (checker === undefined) issues.push(`${path}: shape ${entry.shape} has no checker`);
    else checker(blocks[path], path, issues);
  }
  // Rules between the blocks of one event (§5.5–§5.8).
  if (Object.hasOwn(EVENT_RULES, type)) {
    const paths = new Set([...Object.keys(blocks), ...removedSet]);
    const h = header as Readonly<Record<string, Json>>;
    EVENT_RULES[type]?.(paths, blocks, issues, {
      seq: h["seq"] as number,
      op: (h["op"] as number | undefined) ?? (h["seq"] as number),
    });
  }
  // §5.9 «Deleting a whole slot»: a confirmation or tombstone is at v = 2 exactly in its whole-slot
  // form. A deletion by source may be confirmed at v = 3 too: whether it is, the schema at it says
  // («The `v` of a per-source deletion»), which the kernel checks as it applies it.
  if (type === "deletion.confirmed" || type === "deletion.executed") {
    const v = (header as Readonly<Record<string, Json>>)["v"];
    check(
      v === deletionEventVersion(type, blocks["target"] ?? null) ||
        (type === "deletion.confirmed" && v === 3 && !wholeSlotTarget(type, blocks["target"])),
      "header.v",
      "not the version of its form",
      issues,
    );
  }
  // §5.4: `slot.policy_set` carries `ctx` exactly as a head event, at v ≥ 2 (`policy.set`); the
  // member of the slot-creating operation, at v = 1, has none. One policy, one set of bytes: a
  // non-empty `user_session_only` is exactly at v = 4; below it, `undo_revoke_others` is in the
  // policy exactly at v = 3, so a policy at `apply` with nothing reserved stays at v ≤ 2. At v = 4
  // `undo_revoke_others` may be there or not.
  if (type === "slot.policy_set") {
    const v = (header as Readonly<Record<string, Json>>)["v"];
    const has = "ctx" in blocks || removedSet.has("ctx");
    if (v === 2 || v === 3 || v === 4) check(has, "ctx", "required at v ≥ 2", issues);
    else check(!has, "ctx", "only at v ≥ 2", issues);
    const p = blocks["policy"];
    if (isObject(p)) {
      const keyed = "undo_revoke_others" in p;
      const only = p["user_session_only"];
      const reserved = Array.isArray(only) && only.length > 0;
      check(
        reserved === (v === 4),
        "policy",
        "user_session_only not empty exactly at v = 4",
        issues,
      );
      if (v !== 4)
        check(keyed === (v === 3), "policy", "undo_revoke_others exactly at v = 3", issues);
    }
  }
  // §1.6, §5.8, §6.6: an item event is at v = 2 exactly when it uses a shape of `other_writer`: the
  // reason `other_writer`, `target.other_writer`, or an impact segment on `existence`.
  if (type === "item.created" || type === "item.refreshed") {
    const v = (header as Readonly<Record<string, Json>>)["v"];
    check(
      itemEventVersion(blocks) === v,
      "header.v",
      "2 exactly with a shape of other_writer",
      issues,
    );
  }
  // §5.6, §5.7: `write.head` is at v = 3 exactly with an `ops/<i>/op_sources` (an `origin` or not),
  // else at v = 2 exactly with an `origin`; `source.recorded` at 2 exactly when its kind is
  // `page_action`.
  if (type === "write.head" || type === "source.recorded") {
    const v = (header as Readonly<Record<string, Json>>)["v"];
    check(
      pageEventVersion(type, blocks) === v,
      "header.v",
      type === "write.head"
        ? "3 exactly with ops/<i>/op_sources, else 2 exactly with an origin"
        : "2 exactly with kind page_action",
      issues,
    );
  }
  // §5.10: `premise.changed` is at v = 2 exactly when it repoints a mark or gives a `since`.
  if (type === "premise.changed") {
    const v = (header as Readonly<Record<string, Json>>)["v"];
    check(
      premiseEventVersion(blocks) === v,
      "header.v",
      "2 exactly with a repointed declaration or a since",
      issues,
    );
  }
  // §5.5: a `schema.compiled` is at v = 5 exactly when it uses a `label` (in its definition, or a
  // `change_labels`), else at v = 4 exactly when a linked table's field has aliases, else at v = 3 exactly when it uses a linked table (in its definition,
  // or a `change_link_target`), else at v = 2 exactly when it uses the slot's description (in its
  // definition or as a slot-level `change_description`; compiledEventVersion); at v = 1 the keys
  // are those they always were, so an event at a version other than the one it uses is not
  // well-formed.
  if (type === "schema.compiled") {
    const v = (header as Readonly<Record<string, Json>>)["v"];
    const c = blocks["compiled"];
    const ch = blocks["changes"];
    if (isObject(c) && Array.isArray(ch) && ch.every((x) => isObject(x) && isObject(x["target"]))) {
      const uses = compiledEventVersion(
        {
          ...(typeof c["description"] === "string" ? { description: c["description"] } : {}),
          tables: (Array.isArray(c["tables"]) ? c["tables"] : []).map((t) => ({
            kind: isObject(t) && typeof t["kind"] === "string" ? t["kind"] : "",
            ...(isObject(t) && isObject(t["label"]) ? { label: t["label"] } : {}),
            fields: (isObject(t) && Array.isArray(t["fields"]) ? t["fields"] : []).map((f) => ({
              aliases: isObject(f) && Array.isArray(f["aliases"]) ? f["aliases"] : [],
              ...(isObject(f) && isObject(f["label"]) ? { label: f["label"] } : {}),
            })),
          })),
        },
        ch as unknown as readonly { target: object; change: string }[],
      );
      const labelled = "a label or a change_labels only at v = 5";
      if (v === 5) {
        // A `change_labels` removing the last label leaves a definition of compiler 4 or less (§5.5).
        check(uses === 5, "header.v", "5 without a label or a change_labels", issues);
      } else if (v === 4) {
        check(uses !== 5, "header.v", labelled, issues);
        if (uses !== 5)
          check(uses === 4, "header.v", "4 without a linked table's field aliases", issues);
        check(c["compiler"] === 4, "header.v", "4 with a definition not of compiler 4", issues);
      } else if (v === 3) {
        check(
          uses === 3,
          "header.v",
          uses === 5
            ? labelled
            : uses === 4
              ? "a linked table's field aliases only at v = 4"
              : "3 without a linked table",
          issues,
        );
        // A re-pointing goes with a definition that has a linked table: v = 3 is compiler 3 (§5.5).
        check(c["compiler"] === 3, "header.v", "3 with a definition not of compiler 3", issues);
      } else if (v === 2)
        check(
          uses === 2,
          "header.v",
          uses === 5
            ? labelled
            : uses === 4
              ? "a linked table's field aliases only at v = 4"
              : uses === 3
                ? "a linked table only at v = 3"
                : "2 without the slot's description",
          issues,
        );
      else
        check(
          uses === 1,
          "header.v",
          uses === 5
            ? labelled
            : uses === 4
              ? "a linked table's field aliases only at v = 4"
              : uses === 3
                ? "a linked table only at v = 3"
                : "the slot's description only at v = 2",
          issues,
        );
    }
  }
  // §5.2: an import raises the restore count, so it is at least 1; the user it registers is its
  // actor.
  if (type === "tenant.imported") {
    const h = header as Readonly<Record<string, Json>>;
    const count = h["restore_count"];
    check(typeof count === "number" && count >= 1, "header", "restore_count at least 1", issues);
    const user = blocks["user"];
    if (isObject(user) && "principal" in user) {
      check(user["principal"] === h["actor"], "user", "principal is the actor", issues);
    }
  }
  // §5.3: a connection revokes only itself; a member itself or a connection (one it issued, which
  // `apply` checks).
  if (type === "principal.revoked") {
    const actor = (header as Readonly<Record<string, Json>>)["actor"];
    const p = blocks["principal"];
    if (str(actor) && isId("connection", actor) && isObject(p) && p["principal"] !== actor) {
      issues.push("principal: a connection revokes no principal but itself");
    }
    if (
      isMemberId(actor) &&
      isObject(p) &&
      isMemberId(p["principal"]) &&
      p["principal"] !== actor
    ) {
      issues.push("principal: a member revokes no other member");
    }
    const trigger = (header as Readonly<Record<string, Json>>)["trigger"];
    if (trigger === "oauth_refresh_replay" && isObject(p) && isMemberId(p["principal"])) {
      issues.push("principal: a member has no refresh token to be replayed");
    }
  }
  // §5.3 «Versions»: a connection with `saveslot.artifact` is written at the type's next `v`
  // (`principal.registered` 2, `principal.scope_changed` 3), and one without it never is, so that
  // a kernel that does not know the scope stops on the version instead of taking the event as
  // invalid, and one set of scopes has one writing. A member has a `v` of its own (3 and 4).
  if (type === "principal.registered" || type === "principal.scope_changed") {
    const v = (header as Readonly<Record<string, Json>>)["v"];
    const p = blocks["principal"];
    const memberAt = type === "principal.registered" ? 3 : 4;
    const member = isObject(p) && isMemberId(p["principal"]);
    if (isObject(p) && member !== (v === memberAt))
      issues.push(
        member
          ? `header.v: a member only at v = ${memberAt}`
          : `header.v: ${memberAt} only for a member`,
      );
    else if (isObject(p) && !member && Array.isArray(p["scopes"])) {
      const artifact = p["scopes"].includes("saveslot.artifact");
      const at = type === "principal.registered" ? 2 : 3;
      check(
        artifact === (v === at),
        "header.v",
        artifact ? `saveslot.artifact only at v = ${at}` : `${at} only with saveslot.artifact`,
        issues,
      );
    }
  }
  // §5.3: only `system` (a restore putting back a range) leaves a connection an empty range.
  if (type === "principal.scope_changed") {
    const actor = (header as Readonly<Record<string, Json>>)["actor"];
    const p = blocks["principal"];
    if (actor !== "system" && isObject(p) && Array.isArray(p["slots"]) && p["slots"].length === 0) {
      issues.push("principal: an empty slot range only by system");
    }
  }
  for (const entry of VOCABULARY[type] as readonly VocabularyEntry[]) {
    if (entry.always && !(entry.path in blocks) && !removedSet.has(entry.path)) {
      issues.push(`${entry.path}: required`);
    }
  }
  if (issues.length > 0) return { ok: false, kind: "invalid", issues };
  return { ok: true, type };
}

/**
 * The format version of an `item.created` or `item.refreshed` (§1.6, §5.8, §6.6): 2 exactly when it
 * uses a shape of `other_writer` (the reason, `target.other_writer`, an impact segment on
 * `existence`), 1 otherwise, so an item without them keeps its bytes.
 */
export function itemEventVersion(blocks: Readonly<Record<string, unknown>>): 1 | 2 {
  const t = blocks["target"];
  const uses =
    (isObject(t) && (t["reason"] === "other_writer" || "other_writer" in t)) ||
    Object.entries(blocks).some(
      ([k, b]) => k.startsWith("impact/") && isObject(b) && b["field"] === "existence",
    );
  return uses ? 2 : 1;
}

/**
 * The `v` a `premise.changed` with these blocks is written at (§5.10): 2 with a `repointed`
 * declaration, or one of `changed` with a `since`; else 1.
 */
export function premiseEventVersion(blocks: Readonly<Record<string, unknown>>): 1 | 2 {
  const newer = Object.values(blocks).some((b) => {
    if (typeof b !== "object" || b === null) return false;
    const t = b as { readonly changed?: unknown; readonly repointed?: unknown };
    return (
      t.repointed !== undefined ||
      (Array.isArray(t.changed) &&
        t.changed.some((d) => typeof d === "object" && d !== null && "since" in d))
    );
  });
  return newer ? 2 : 1;
}

/**
 * The format version of a `write.head` or a `source.recorded` (§5.6, §5.7): a head is at 3 exactly
 * with an `ops/<i>/op_sources`, an `origin` or not; else 2 exactly with an `origin`, or of the
 * kind `page_action`; 1 otherwise, so every other write keeps its bytes.
 */
export function pageEventVersion(
  type: "write.head" | "source.recorded",
  blocks: Readonly<Record<string, unknown>>,
): 1 | 2 | 3 {
  if (type === "write.head") {
    if (Object.keys(blocks).some((p) => /^ops\/\d+\/op_sources$/.test(p))) return 3;
    return "origin" in blocks ? 2 : 1;
  }
  const t = blocks["target"];
  return isObject(t) && t["kind"] === "page_action" ? 2 : 1;
}
