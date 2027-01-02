// Exit codes and the text of an error (docs/zh-CN/spec/06-cli.md §6.2, §6.3). The text is general:
// it goes by `code`, `reason` and `message`, not by each code's detail fields, so it does not wait
// for those to settle; `--json` gives the whole error object as answered.

import {
  ARTIFACT_BLOCK_TYPES,
  ClientUsageError,
  ContractCallError,
  CredentialError,
  DECISIONS,
  ERROR_CODES,
  ERROR_REASONS,
  type ErrorCode,
  type ErrorReason,
  FIELD_TYPES,
  LOOKUP_GROUP_BY,
  OAuthError,
  SOURCE_KINDS,
  SQL_REASONS,
  TIME_DEPENDENCIES,
  TransportError,
  VALIDATION_DETAIL_CODES,
} from "@fluxvita/saveslot-client";
import { blockedBy, closedLines, switchBlockedBy } from "./render/pending.ts";
import {
  code,
  confirmHandle,
  id,
  join,
  type Line,
  num,
  t,
  time,
  untrusted,
  words,
} from "./render/text.ts";
import { idOf, periodOf, type R } from "./render/values.ts";
import { TEXTS } from "./texts.ts";

/** 06 §6.2, by contract code; `rate_limited` by its reason. A code not here exits 5. */
export const EXIT_BY_CODE: ReadonlyMap<ErrorCode, number> = new Map<ErrorCode, number>([
  ["internal", 1],
  ["read_first", 3],
  ["confirmation_mismatch", 3],
  // The CLI shows values whole and passes no limit (04-contract «Replacing a text value the caller
  // was shown only in part»), so it does not get this; "read it whole first".
  ["partially_shown", 3],
  ["item_closed", 3],
  ["preview_outdated", 3],
  ["handle_expired", 3],
  ["draft_outdated", 3],
  ["schema_incompatible", 3],
  ["artifact_outdated", 3],
  ["not_found", 4],
  ["unknown_table", 4],
  ["unknown_field", 4],
  ["invalid_argument", 5],
  ["validation_failed", 5],
  ["field_unmatched", 5],
  ["sql_rejected", 5],
  ["sql_timeout", 5],
  ["too_large", 5],
  ["derived_readonly", 5],
  ["revoked", 5],
  ["not_in_this_version", 5],
  ["import_rejected", 5],
  ["rate_limited", 5],
  ["unauthenticated", 6],
  ["insufficient_scope", 6],
  // Only a web session is answered this; the CLI, a login of its own, runs the operation.
  ["reverification_required", 6],
  ["unavailable", 7],
]);

/** The contract's codes, for writing a code outside the boundary. */
const CODES: ReadonlySet<string> = new Set<string>(ERROR_CODES);
const DETAIL_CODES: ReadonlySet<string> = new Set<string>(VALIDATION_DETAIL_CODES);
/** The provider of linked tables the service gives its channels by (05 §6 `channel_tables`). */
const LINK_PROVIDERS: ReadonlySet<string> = new Set(["channels"]);
/** The contract's reasons, every code's (04-contract-types §9): saveslot's own words, as MCP shows them. */
const REASONS: ReadonlySet<string> = new Set<string>(Object.values(ERROR_REASONS).flat());
const SQL_REASON: ReadonlySet<string> = new Set<string>(SQL_REASONS);
/**
 * Allowed values that are saveslot's own codes, as MCP has them (render.ts `ALLOWED_CODES`), the
 * kinds of block among them: an enum field's values are the user's, inside the boundary unless
 * they are one of these.
 */
const ALLOWED_CODES: ReadonlySet<string> = new Set<string>([
  ...FIELD_TYPES,
  ...TIME_DEPENDENCIES,
  ...DECISIONS,
  ...SOURCE_KINDS,
  ...LOOKUP_GROUP_BY,
  ...ARTIFACT_BLOCK_TYPES,
]);

// The reasons the exit code goes by, checked against the contract's table at compile time.
const BUSY: ErrorReason<"rate_limited"> = "busy";
const CANDIDATE_REQUIRED: ErrorReason<"invalid_argument"> = "candidate_required";
const SCHEMA: ErrorReason<"validation_failed"> = "schema";
const SLOT: ErrorReason<"not_found"> = "slot";
const SKILL: ErrorReason<"not_found"> = "skill";
const SKILL_FILE: ErrorReason<"not_found"> = "skill_file";

/** The exit code of a contract error: §6.2; `rate_limited` with reason `busy` is 7. */
export function exitOf(errorCode: string, reason: unknown): number {
  if (errorCode === "rate_limited" && reason === BUSY) return 7;
  // A conflict with several candidates and none named: a usage error (06 §5.2).
  if (errorCode === "invalid_argument" && reason === CANDIDATE_REQUIRED) return 2;
  return EXIT_BY_CODE.get(errorCode as ErrorCode) ?? 5;
}

/** Statuses that say "busy, later" whatever the body: the server's or a proxy's in front of it. */
export const BUSY_STATUSES: ReadonlySet<number> = new Set([429, 502, 503, 504]);

/**
 * An answer saying busy or limited that is no contract error: a status above, or OAuth's
 * `temporarily_unavailable`. 7, try again later (06 §6.2), for a sign-in and its renewal alike.
 */
export function busyAnswer(e: unknown): boolean {
  if (e instanceof TransportError) {
    return e.code === "bad_answer" && e.status !== undefined && BUSY_STATUSES.has(e.status);
  }
  return e instanceof OAuthError && e.code === "temporarily_unavailable";
}

/** What the command says on stderr for an error, and its exit code; never a token or a path. */
export function describeError(
  e: unknown,
  o: {
    /** false: no general next step (the caller says its own; the code's is not about this). */
    readonly nextStep?: boolean;
    /** The command ran against a server profile: a transport failure is the server's. */
    readonly remote?: boolean;
    /** The command's ops are records (`record upsert`): a detail's op is "record n" (05 §6). */
    readonly records?: boolean;
  } = {},
): { readonly lines: Line[]; readonly exit: number } {
  if (e instanceof ContractCallError) {
    const reason = Object.hasOwn(e.body, "reason") ? e.body["reason"] : undefined;
    const message = Object.hasOwn(e.body, "message") ? e.body["message"] : undefined;
    const head = t`error ${code(e.code, CODES)}`;
    const lines: Line[] = [
      [
        ...head,
        ...(typeof reason === "string" ? t` (${code(reason, REASONS)})` : []),
        ...(typeof message === "string" ? t`: ${untrusted(message)}` : []),
      ],
    ];
    // Which parameter, what name is not there and the nearest that are, as the MCP text gives them
    // (05-surfaces «The text of errors»): the path is the contract's, not the command's option.
    const param = Object.hasOwn(e.body, "param") ? e.body["param"] : undefined;
    if (typeof param === "string" && param !== "")
      lines.push(t`  ${words(TEXTS.parameter)} ${untrusted(param)}`);
    const name = Object.hasOwn(e.body, "name") ? e.body["name"] : undefined;
    // A read's message quotes the name already; a write's does not.
    if (
      (e.code === "unknown_field" || e.code === "unknown_table") &&
      typeof name === "string" &&
      !(typeof message === "string" && message.includes(JSON.stringify(name)))
    )
      lines.push(t`  ${words(TEXTS.nameNotFound)} ${untrusted(name)}`);
    const nearest = Object.hasOwn(e.body, "nearest") ? e.body["nearest"] : undefined;
    if (Array.isArray(nearest) && nearest.length > 0)
      lines.push(
        t`  ${words(TEXTS.nearestNames)} ${join(
          nearest.map((x) => [untrusted(String(x))]),
          t`, `,
        )}`,
      );
    // `history` on a table dropped since: what still reads it, as the MCP text says it.
    const dropped = Object.hasOwn(e.body, "dropped") ? e.body["dropped"] : undefined;
    const by = (dropped as { seq?: unknown } | null | undefined)?.seq;
    if (typeof by === "number")
      lines.push(t`  ${words(TEXTS.droppedBy)} #${num(by)}. ${words(TEXTS.droppedRead)}`);
    // Each detail (a compile failure's positions among them, 06 §4.3 slot create; a write's fields
    // without a value, by op, table, field and stretch, 04-contract-types §9): its code, and where
    // it is. The stretch is written as reads write periods (open at the start, or all time).
    const details = Object.hasOwn(e.body, "details") ? e.body["details"] : undefined;
    for (const d of Array.isArray(details) ? details : []) {
      const x = (typeof d === "object" && d !== null ? d : {}) as Record<string, unknown>;
      // The keys are the CLI's own words; their values come from the service, inside the boundary.
      const where = (["op", "path", "table", "field", "line"] as const)
        .filter((k) => x[k] !== undefined)
        .map(
          (k) =>
            t`${words(TEXTS.detailKey(k === "op" && o.records === true ? "record" : k))} ${typeof x[k] === "number" ? num(x[k] as number) : untrusted(String(x[k]))}`,
        );
      if (typeof x["valid"] === "object" && x["valid"] !== null) {
        where.push(t`${words(TEXTS.detailValid)} ${periodOf(x["valid"])}`);
      }
      if (typeof x["revoked_by"] === "number") {
        where.push(t`${words(TEXTS.detailRevokedBy)} ${num(x["revoked_by"])}`);
      }
      // The bound passed, as the MCP text gives it too.
      const n = (v: unknown) =>
        typeof v === "string" && /^(0|[1-9][0-9]{0,8})$/.test(v)
          ? num(Number(v))
          : untrusted(String(v));
      const bound = [
        ...(x["max"] !== undefined ? [t`${words(TEXTS.detailMax)} ${n(x["max"])}`] : []),
        ...(x["min"] !== undefined ? [t`${words(TEXTS.detailMin)} ${n(x["min"])}`] : []),
        // Why a rule's SQL was refused, as the MCP text gives it (05 §7): the contract's code.
        ...(typeof x["sql_reason"] === "string"
          ? [t`${words(TEXTS.detailSqlReason)} ${code(x["sql_reason"], SQL_REASON)}`]
          : []),
        // What `sql` says of an Artifact's query: it can quote the SQL's names, so inside the boundary.
        ...(typeof x["sql_message"] === "string" ? [t`${untrusted(x["sql_message"])}`] : []),
        // A binding's query as it is (04-contract-types §9 `columns`), as the MCP text gives it.
        ...(Array.isArray(x["columns"]) && x["columns"].length > 0
          ? [
              t`${words(TEXTS.detailColumns)} ${join(
                (x["columns"] as unknown[]).map((c) => {
                  const col = (typeof c === "object" && c !== null ? c : {}) as Record<
                    string,
                    unknown
                  >;
                  return [
                    untrusted(String(col["name"] ?? "")),
                    ...t` ${untrusted(String(col["type"] ?? ""))}`,
                    ...(col["unit"] !== undefined ? t` (${untrusted(String(col["unit"]))})` : []),
                  ];
                }),
                t`, `,
              )}`,
            ]
          : []),
        // A provider's reason for `link_refused`: outside text, inside the boundary (05 §5).
        ...(typeof x["provider_reason"] === "string"
          ? [
              t`${words(TEXTS.detailProviderReason)} ${untrusted(x["provider_reason"])}${
                x["provider_reason_truncated"] === true
                  ? t` ${words(TEXTS.detailProviderReasonCut)}`
                  : []
              }`,
            ]
          : []),
      ];
      lines.push([
        ...t`  ${code(String(x["code"] ?? ""), DETAIL_CODES)}`,
        ...(bound.length > 0 ? t` (${join(bound, t`, `)})` : []),
        ...(where.length > 0 ? t`${words(TEXTS.detail)} ${join(where, t`, `)}` : []),
      ]);
      // The rule an alias breaks, in the CLI's words (07 «Schema document format · Aliases»).
      const rules =
        x["code"] === "alias_invalid"
          ? TEXTS.aliasRule
          : x["code"] === "label_invalid"
            ? TEXTS.labelRule
            : undefined;
      // The rule a display name breaks, likewise (07 «Display names»).
      const rule =
        rules !== undefined && typeof x["reason"] === "string" && Object.hasOwn(rules, x["reason"])
          ? rules[x["reason"]]
          : undefined;
      if (rule !== undefined) lines.push(t`    ${words(rule)}`);
      // A linked table's provider or target not found (05 §7): copy them as channel tables gives
      // them, without the boundary's marks, which a target copied with them never matches.
      if (x["code"] === "link_provider_unknown") {
        const names = Array.isArray(x["providers"]) ? (x["providers"] as unknown[]) : [];
        lines.push(
          t`    ${words(TEXTS.linkProviderUnknown)} ${join(
            names.map((n) => [code(String(n), LINK_PROVIDERS)]),
            t`, `,
          )}`,
          t`    ${words(TEXTS.linkProviderCopy)}`,
        );
      }
      if (x["code"] === "link_target_not_found") {
        lines.push(t`    ${words(TEXTS.linkTargetNotFound)}`);
      }
      // A fix the service worked out from what the caller wrote: inside the boundary.
      if (typeof x["suggestion"] === "string") {
        lines.push(t`    ${words(TEXTS.detailSuggestion)} ${untrusted(x["suggestion"])}`);
      }
      // As many slots as the tenant may have: there is no way yet to make room.
      if (x["code"] === "out_of_bounds" && x["path"] === "slot" && x["max"] !== undefined) {
        lines.push(t`  ${words(TEXTS.slotsFull)}`);
      }
    }
    // The item's version now, for one that changed since it was read (06 §5.2).
    const current = Object.hasOwn(e.body, "current") ? e.body["current"] : undefined;
    if (typeof current === "object" && current !== null && Object.hasOwn(current, "item_ver")) {
      lines.push(
        t`  ${words(TEXTS.itemVersionNow)} ${id(String((current as { item_ver: unknown }).item_ver))}`,
      );
    }
    // A deletion whose preview is outdated: the new preview's handle (06 §5.3: without a terminal
    // the new dc_ is output), or, when the deletion is refused now, why.
    const confirm = Object.hasOwn(e.body, "confirm") ? e.body["confirm"] : undefined;
    if (typeof confirm === "string") {
      lines.push(
        t`  ${words(TEXTS.newHandle)} ${confirmHandle(confirm)} (${words(TEXTS.validUntil)} ${time(String(e.body["confirm_expires_at"] ?? ""))})`,
      );
    }
    const refused = Object.hasOwn(e.body, "preview_refused")
      ? e.body["preview_refused"]
      : undefined;
    if (typeof refused === "object" && refused !== null) {
      const x = refused as Record<string, unknown>;
      lines.push(
        t`  ${words(TEXTS.refusedNow)} ${code(String(x["code"] ?? ""), CODES)}${typeof x["reason"] === "string" ? t` (${untrusted(x["reason"])})` : []}`,
      );
    }
    // A deletion's handle confirmed already: the deletion it confirmed (04-contract «delete»).
    const deletion = Object.hasOwn(e.body, "deletion") ? e.body["deletion"] : undefined;
    if (e.code === "handle_expired" && reason === "executed" && typeof deletion === "string") {
      lines.push(t`  ${words(TEXTS.confirmedAlready)} ${id(deletion)}`);
    }
    // Sources a deletion cannot take (04-contract «deletion_preview» `not_found`): each one and why;
    // one a deletion is pending on, that deletion's item.
    const sources = Object.hasOwn(e.body, "sources") ? e.body["sources"] : undefined;
    if (e.code === "not_found" && Array.isArray(sources)) {
      for (const s of sources) {
        const x = (typeof s === "object" && s !== null ? s : {}) as Record<string, unknown>;
        const state = typeof x["state"] === "string" ? x["state"] : "";
        const said = Object.hasOwn(TEXTS.sourceState, state)
          ? [words(TEXTS.sourceState[state as keyof typeof TEXTS.sourceState])]
          : [untrusted(state)];
        lines.push(
          t`  ${words(TEXTS.sourceKey)} ${id(String(x["id"] ?? ""))}: ${said}${
            typeof x["deletion"] === "string"
              ? t` (${words(TEXTS.sourceDeletion)} ${id(x["deletion"])})`
              : []
          }`,
        );
      }
    }
    // An item closed already: how it ended, as its details say it (04-contract-types §9).
    if (e.code === "item_closed") lines.push(...closedLines(e.body as R));
    // A deletion past its grace period, not executed yet: when that period ended.
    if (
      e.code === "item_closed" &&
      reason === "expired" &&
      typeof e.body["expires_at"] === "string"
    ) {
      lines.push(t`  ${words(TEXTS.graceEnded)} ${time(e.body["expires_at"])}`);
    }
    // A whole slot's deletion cancelled already, its cancellation not in the log (04-contract §17).
    if (e.code === "item_closed" && reason === "cancelled")
      lines.push(t`  ${words(TEXTS.cancelledBefore)}`);
    // A target a deletion still pending affects: which, when it is due, and the two ways on (06 §5.3).
    const deletions = Object.hasOwn(e.body, "deletions") ? e.body["deletions"] : undefined;
    if (reason === "pending_deletion_target" && Array.isArray(deletions) && deletions.length > 0) {
      // A draft's confirmation: no target, the decision is what is refused.
      lines.push(
        e.body["param"] === "decision"
          ? t`  ${switchBlockedBy(deletions, e.body["expires_at"])}`
          : t`  ${blockedBy(t`the target`, deletions, e.body["expires_at"])}`,
      );
    }
    // A name a frozen slot keeps (03-deletion «Deleting a whole slot», "Its name stays taken";
    // 06 §5.3): which deletion keeps it and when it is due.
    if (
      reason === "name_pending_deletion" &&
      typeof e.body["deletion"] === "string" &&
      typeof e.body["expires_at"] === "string"
    ) {
      const d = e.body["deletion"];
      lines.push(
        t`  the name is kept by a slot whose deletion is pending (${idOf(d)}; due ${time(e.body["expires_at"])}): it is free once the deletion has run; to have that slot back: saveslot deletion cancel ${idOf(d)}`,
      );
    }
    // A slot with records is not removed but deleted (06 §4 `slot remove`); one with a schema change
    // still open has no records, and says what to resolve.
    if (reason === "slot_not_empty" && e.body["cause"] !== "open_schema_change") {
      lines.push(t`  ${words(TEXTS.slotDeleteInstead)}`);
    }
    // Several entities with a value hold the key given (05-time «Writing by `entity_key`»): which.
    const entities = Object.hasOwn(e.body, "entities") ? e.body["entities"] : undefined;
    if (reason === "entity_key_shared" && Array.isArray(entities) && entities.length > 0) {
      lines.push(
        t`  held by ${entities.flatMap((x, i) => (i === 0 ? idOf(x) : t`, ${idOf(x)}`))}: name the one meant by its ID instead; to have one again, revoke the other by its ID, through an Agent or with saveslot record write (intent revoke, entity)`,
      );
    }
    // An undo of a write whose changes were all on fields dropped since: which.
    const gone = Object.hasOwn(e.body, "dropped_fields") ? e.body["dropped_fields"] : undefined;
    if (Array.isArray(gone) && gone.length > 0) {
      lines.push(
        t`  dropped from the schema since, so not written back: ${gone.flatMap((f, i) => (i === 0 ? untrusted(String(f)) : t`, ${untrusted(String(f))}`))}`,
      );
    }
    // Going back refused: the required fields it would leave empty.
    const empty = Object.hasOwn(e.body, "empty_fields") ? e.body["empty_fields"] : undefined;
    if (Array.isArray(empty) && empty.length > 0) {
      lines.push(
        t`  would be left without a value: ${empty.flatMap((f, i) => (i === 0 ? untrusted(String(f)) : t`, ${untrusted(String(f))}`))}`,
      );
    }
    // The candidates to name with --candidate.
    const choices = Object.hasOwn(e.body, "candidate_choices")
      ? e.body["candidate_choices"]
      : undefined;
    for (const c of Array.isArray(choices) ? choices : []) {
      const x = (typeof c === "object" && c !== null ? c : {}) as Record<string, unknown>;
      lines.push(
        t`  --candidate ${typeof x["index"] === "number" ? num(x["index"]) : untrusted(String(x["index"]))} (#${typeof x["seq"] === "number" ? num(x["seq"]) : untrusted(String(x["seq"]))})`,
      );
    }
    // A complete correct example the service gives (04-contract-types §9), as JSON as MCP gives it
    // (05-surfaces «The text of errors»): its keys are the contract's parameters, and it may hold
    // the caller's names.
    const example = Object.hasOwn(e.body, "example") ? e.body["example"] : undefined;
    if (typeof example === "object" && example !== null && !Array.isArray(example)) {
      lines.push(t`  ${words(TEXTS.example)} ${untrusted(JSON.stringify(example))}`);
    }
    // A parameter of a few values: those the service takes (a decision an item takes, say).
    const allowed = Object.hasOwn(e.body, "allowed_values") ? e.body["allowed_values"] : undefined;
    if (Array.isArray(allowed) && allowed.length > 0) {
      lines.push(
        t`  ${words(TEXTS.allowedValues)} ${join(
          allowed.map((v) => [code(String(v), ALLOWED_CODES)]),
          t` / `,
        )}`,
      );
    }
    // Aliases not a list of strings in a schema document: the shape, as MCP says it (05 §7).
    if (
      e.code === "invalid_argument" &&
      typeof param === "string" &&
      /^tables\/[0-9]+\/(?:fields\/[0-9]+\/)?aliases(?:\/[0-9]+)?$/.test(param)
    ) {
      lines.push(t`  ${words(TEXTS.aliasesShape)}`);
    }
    if (e.code === "invalid_argument" && reason === "malformed" && param === "aliases") {
      lines.push(t`  ${words(TEXTS.aliasesOnSlot)}`);
    }
    const hint = o.nextStep === false ? undefined : nextStepOf(e, reason);
    if (hint !== undefined) lines.push(t`  ${words(hint)}`);
    return { lines, exit: exitOf(e.code, reason) };
  }
  if (e instanceof CredentialError) {
    // A profile's lock still held after its full wait: try again later, as setup's lock.
    const lines: Line[] = [[words(TEXTS.credential(e.code))]];
    // Which directory or file is open to others: the home, credentials/ or a file in it.
    if (e.code === "permissions" && e.path !== undefined) {
      lines.push(t`  ${words(TEXTS.credentialRefusedPath)} ${untrusted(e.path)}`);
    }
    // A profile that is not there is not found (4), as a name the contract does not find (06 §6.2).
    return { lines, exit: e.code === "busy" ? 7 : e.code === "unknown_profile" ? 4 : 6 };
  }
  if (busyAnswer(e)) return { lines: [[words(TEXTS.busy(o.remote === true))]], exit: 7 };
  // A sign-in's renewal refused for another reason than its end (that one is `refresh_refused`).
  if (e instanceof OAuthError) return { lines: [[words(TEXTS.renewRefused)]], exit: 6 };
  if (e instanceof TransportError) {
    return {
      lines: [[words(TEXTS.transport(e.code, o.remote === true))]],
      exit: e.code === "bad_answer" ? 1 : 7,
    };
  }
  if (e instanceof ClientUsageError) {
    return { lines: [t`error: ${untrusted(e.message)}`], exit: 2 };
  }
  return { lines: [[words(TEXTS.internal)]], exit: 1 };
}

/**
 * The next step of a contract error (06 §6.3): by its code; a schema document's by what it says,
 * and something not found by its reason.
 */
function nextStepOf(e: ContractCallError, reason: unknown) {
  // An import refused for a deletion's placeholders (03-deletion «Import into an empty tenant»): what to do, with the confirmation's `seq` the refusal carries.
  const seq =
    typeof e.body["seq"] === "number" && Number.isSafeInteger(e.body["seq"]) && e.body["seq"] > 0
      ? (e.body["seq"] as number)
      : undefined;
  if (
    e.code === "import_rejected" &&
    reason === "replay_failed" &&
    e.body["kind"] === "pending_deletion_placeholder"
  )
    return TEXTS.importPlaceholders(seq);
  if (e.code === "not_found") {
    if (reason === SLOT) return TEXTS.notFoundSlot;
    if (reason === SKILL) return TEXTS.notFoundSkill;
    if (reason === SKILL_FILE) return TEXTS.notFoundSkillFile;
  }
  if (e.code === "validation_failed" && reason === SCHEMA) {
    const details = Object.hasOwn(e.body, "details") ? e.body["details"] : undefined;
    const taken =
      Array.isArray(details) &&
      details.some(
        (d) =>
          typeof d === "object" &&
          d !== null &&
          (d as { code?: unknown }).code === "duplicate_name" &&
          (d as { path?: unknown }).path === "slot",
      );
    return taken ? TEXTS.slotNameTaken : TEXTS.schemaRefused;
  }
  return TEXTS.nextStep.get(e.code as ErrorCode);
}

/** Whether an error's details point at `path` in the document. */
function detailAt(e: ContractCallError, path: string): boolean {
  const details = Object.hasOwn(e.body, "details") ? e.body["details"] : undefined;
  return (
    Array.isArray(details) &&
    details.some(
      (d) => typeof d === "object" && d !== null && (d as { path?: unknown }).path === path,
    )
  );
}

/**
 * A slot's time zone refused when the command line gave one (`slot create`, `setup`): what it
 * takes. Undefined for any other error.
 */
export function timezoneHint(e: unknown, given: boolean) {
  return given && e instanceof ContractCallError && detailAt(e, "timezone")
    ? TEXTS.timezoneRefused
    : undefined;
}
