// Each result's text (docs/zh-CN/spec/06-cli.md §4, §6.1). A value goes outside the boundary only
// through a shape check in ./text.ts; a stored or caller-written string goes inside, always.

import {
  type CatalogList,
  type CatalogTables,
  type CommonResult,
  FIELD_TYPES,
  GRANULARITIES,
  itemsText,
  NOTICE_CODES,
  type PageResult,
  REF_TARGETS,
  ROUNDINGS,
  type SchemaDraftResult,
  TIME_DEPENDENCIES,
  WARNING_CODES,
} from "@fluxvita/saveslot-client";
import { TEMPLATES } from "../templates.ts";
import { gap, type Static, TEXTS } from "../texts.ts";
import { noticeText, OP, type OpUnit, warningText } from "./reminders.ts";
import {
  bizTime,
  code,
  handle,
  id,
  inZone,
  join,
  type Line,
  name,
  num,
  type Part,
  t,
  table,
  untrusted,
  viewLine,
  words,
} from "./text.ts";

const WARNINGS: ReadonlySet<string> = new Set<string>(WARNING_CODES);
const TYPES: ReadonlySet<string> = new Set<string>(FIELD_TYPES);
const GRANULARITY: ReadonlySet<string> = new Set<string>(GRANULARITIES);
const DEPENDENCY: ReadonlySet<string> = new Set<string>(TIME_DEPENDENCIES);
const NOTICES: ReadonlySet<string> = new Set<string>(NOTICE_CODES);
const ROUNDING: ReadonlySet<string> = new Set<string>(ROUNDINGS);
const REF_TARGET: ReadonlySet<string> = new Set<string>(REF_TARGETS);

/** A field of a warning or a notice besides its code: `key=value`, both inside unless a number. */
function field(k: string, v: unknown): Part[] {
  const value = typeof v === "number" ? num(v) : untrusted(JSON.stringify(v));
  return t`${untrusted(k)}=${value}`;
}

/**
 * Every warning, then the notices (06 §6.1): a sentence each (./reminders.ts); a code the contract
 * does not have as its fields, the code outside when it is the contract's.
 */
export function warningsAndNotices(r: CommonResult, unit: OpUnit = OP): Line[] {
  const out: Line[] = [];
  const each = (
    label: Static,
    set: ReadonlySet<string>,
    xs: readonly unknown[] | undefined,
    text: (x: unknown) => Part[] | undefined,
  ) => {
    for (const x of xs ?? []) {
      const said = text(x);
      if (said !== undefined) {
        out.push(t`${words(label)}: ${said}`);
        continue;
      }
      const o = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>;
      const c = typeof o["code"] === "string" ? o["code"] : "";
      const rest = Object.keys(o)
        .filter((k) => k !== "code")
        .map((k) => field(k, o[k]));
      out.push([
        ...t`${words(label)} ${code(c, set)}`,
        ...(rest.length > 0 ? t` ${join(rest, t` `)}` : []),
      ]);
    }
  };
  each(TEXTS.warning, WARNINGS, r.warnings, (w) => warningText(w, unit));
  each(TEXTS.notice, NOTICES, r.notices, noticeText);
  return out;
}

/** How much of a paged result was shown, and the next page's handle. */
function paging(r: PageResult, shown: number, next: (cursor: Part) => Line): Line[] {
  const out: Line[] = [];
  if (shown < r.total) out.push([words(TEXTS.shownOf(shown, r.total))]);
  if (r.next_cursor !== undefined)
    out.push([...t`${words(TEXTS.more)} `, ...next(handle(r.next_cursor))]);
  return out;
}

/** ` · aliases: …` of a table in `saveslot slot list`: the schema author's text, each inside. */
function aliasesOf(aliases: readonly string[] | undefined): Line {
  if (aliases === undefined || aliases.length === 0) return [];
  return t` · ${words(TEXTS.aliases)} ${join(
    aliases.map((a) => [untrusted(a)]),
    t`, `,
  )}`;
}

/**
 * ` · aliases: …` of a table or field in `saveslot slot describe`: all inside one boundary, as MCP
 * slot_describe writes them, an alias holding a comma or a double quote quoted.
 */
function aliasesTogether(aliases: readonly string[] | undefined): Line {
  if (aliases === undefined || aliases.length === 0) return [];
  return t` · ${words(TEXTS.aliases)} ${untrusted(itemsText(aliases))}`;
}

/**
 * ` · label: …` of a table or field that has display names (07 «Display names»), as MCP
 * slot_describe writes them: every language, `tag name` each, all inside one boundary. The list of
 * slots has none.
 */
function labelOf(label: unknown): Line {
  if (label === null || typeof label !== "object" || Array.isArray(label)) return [];
  // By tag, as MCP writes them: the label's own order, not how it was stored.
  const entries = Object.entries(label as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  if (entries.length === 0) return [];
  return t` · ${words(TEXTS.label)} ${untrusted(entries.map(([tag, v]) => `${tag} ${String(v)}`).join(", "))}`;
}

const ROWS_ABOUT: ReadonlySet<string> = new Set(["<10", "10+", "100+", "1k+", "10k+", "100k+"]);

/**
 * A slot's hints on a line of their own, as MCP `slot_list` writes them (06 §4.3): the common
 * values (inside), the latest record, the order of magnitude of rows; the ones absent left out.
 */
function hintsOf(h: CatalogList["slots"][number]["hints"]): Line {
  if (h === undefined) return [];
  const parts: Line[] = [];
  if (h.common !== undefined && h.common.length > 0)
    parts.push(t`${words(TEXTS.hintsCommon)} ${untrusted(itemsText(h.common))}`);
  if (h.latest !== undefined) parts.push(t`${words(TEXTS.hintsLatest)} ${bizTime(h.latest)}`);
  if (ROWS_ABOUT.has(h.rows_about)) parts.push([words(TEXTS.hintsRows(h.rows_about))]);
  return join(parts, t` · `);
}

/** `saveslot slot list` (06 §4.3): each slot with its schema version; each table, derived ones marked. */
export function catalogList(r: CatalogList): Line[] {
  const out: Line[] = [];
  if (r.slots.length === 0) out.push([words(TEXTS.noSlots)]);
  let shown = 0;
  for (const s of r.slots) {
    // Which version it migrates to, and a failed build's item, as MCP says them.
    const m = s.migration;
    const migrating =
      m === undefined
        ? []
        : m.state === "failed" && m.item !== undefined
          ? t` · ${words(TEXTS.migratingTo)}${num(m.target_sv)}: ${words(TEXTS.migrationFailed)} ${id(m.item)}`
          : t` · ${words(TEXTS.migratingTo)}${num(m.target_sv)}`;
    // The slot's description after its time zone (06 §4.3 `saveslot slot list`).
    const described = s.description !== undefined ? t` · ${untrusted(s.description)}` : [];
    out.push(
      t`${name(s.slot)} · ${words(TEXTS.schemaVersion)}${num(s.sv)} · ${untrusted(s.timezone)}${described}${migrating}`,
    );
    const hints = hintsOf(s.hints);
    if (hints.length > 0) out.push(t`  ${hints}`);
    for (const x of s.tables) {
      shown++;
      const kind =
        x.kind === "derived"
          ? t` (${words(TEXTS.derived)})`
          : x.kind === "linked"
            ? t` (${words(TEXTS.linked)})`
            : [];
      out.push(t`  ${table(x.table)}${kind}  ${untrusted(x.description)}${aliasesOf(x.aliases)}`);
    }
  }
  if ((r.hints_omitted ?? 0) > 0) out.push([words(TEXTS.hintsOmitted(r.hints_omitted ?? 0))]);
  out.push(...paging(r, shown, (cursor) => t`saveslot slot list --cursor ${cursor}`));
  out.push(...warningsAndNotices(r));
  return out;
}

/** `saveslot slot templates` (06 §4.3): each template's name and what it holds. */
export function schemaTemplates(): Line[] {
  return [...TEMPLATES.keys()].map(
    (n) => t`${name(n)}${words(gap(10 - n.length))}${words(TEXTS.templates.get(n) ?? gap(0))}`,
  );
}

/** The day before a date: the inclusive end of a period that ends at it (05 §4.1). */
function dayBefore(d: string): string {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() - 1);
  return Number.isNaN(x.getTime()) ? d : x.toISOString().slice(0, 10);
}

/**
 * A table's business-time range (05 §3, §4.1): an event table's two values, instants as the slot's
 * wall clock; a state table's as a period: from, to (inclusive by the day, or until), or from only
 * when a segment runs on. Endpoints are business times the service computed, outside the boundary
 * when they have their shape.
 */
function rangeOf(tb: CatalogTables["tables"][number], r: { from: string; to?: string }): Part[] {
  const day = (x: string) => (/^\d{4}-\d{2}-\d{2}$/.test(x) ? bizTime(x) : inZone(x, tb.timezone));
  if (tb.time?.type !== "state") return t`${day(r.from)} ${words(TEXTS.to)} ${day(r.to ?? r.from)}`;
  if (r.to === undefined) return t`${words(TEXTS.from)} ${bizTime(r.from)}`;
  return tb.time.granularity === "date"
    ? t`${bizTime(r.from)} ${words(TEXTS.to)} ${bizTime(dayBefore(r.to))} ${words(TEXTS.inclusive)}`
    : t`${bizTime(r.from)} ${words(TEXTS.until)} ${bizTime(r.to)}`;
}

/**
 * `saveslot slot describe` (06 §4.3, the text of MCP's `slot_describe`, with the rule's text):
 * each table's header with its kind, time and data profile; its columns as `name | type | rules |
 * description`; its table rules.
 */
export function catalogTables(r: CatalogTables): Line[] {
  const out: Line[] = [];
  let slotShown: string | undefined;
  for (const tb of r.tables) {
    const tm = tb.time;
    const linked = tb.kind === "linked";
    const kind =
      tb.kind === "derived"
        ? t`${words(TEXTS.derivedKind)}`
        : tm?.type === "event"
          ? t`${words(linked ? TEXTS.linkedEventBy : TEXTS.eventBy)} ${name(tm.field)}`
          : tm?.type === "state"
            ? t`${words(linked ? TEXTS.linkedStateBy : TEXTS.stateBy)} ${code(tm.granularity, GRANULARITY)}`
            : t`${words(linked ? TEXTS.linkedNoTime : TEXTS.noTime)}`;
    // The slot's line once for its tables in a row, as MCP writes it.
    const head = JSON.stringify([tb.slot, tb.sv, tb.timezone]);
    if (head !== slotShown) {
      out.push(
        t`${name(tb.slot)} · ${words(TEXTS.schemaVersion)}${num(tb.sv)} · ${untrusted(tb.timezone)}`,
      );
      slotShown = head;
    }
    out.push(
      t`${words(TEXTS.tableHead)} ${table(tb.table)} (${kind})${profileOf(tb)}${providerFactsOf(tb)} · ${untrusted(tb.description)}${aliasesTogether(tb.aliases)}${labelOf(tb.label)}`,
    );
    // Only a base table has records of its own to lose (07 «Who confirms dropping a table»); the
    // command line acts as the user, who may drop it, so it is always said, as MCP says it when
    // the credential is not given (05 §6).
    const rows = tb.profile?.rows;
    if (tb.kind !== "derived" && !linked && rows !== undefined && rows > 0) {
      out.push(
        t`  ${words(TEXTS.dropTakes)} ${num(rows)} ${words(rows === 1 ? TEXTS.rowWord : TEXTS.rowsWord)} ${words(TEXTS.dropConsequence)}`,
      );
    }
    if (tb.fields.length > 0) {
      out.push(t`  ${words(TEXTS.columnsHead)}`);
      for (const f of tb.fields) out.push(fieldLine(f as unknown as Record<string, unknown>));
    }
    const x = tb as unknown as Record<string, unknown>;
    const names = (v: unknown, sep: Line) =>
      join(
        (Array.isArray(v) ? v : []).map((f) => [name(String(f))]),
        sep,
      );
    const rules: Line[] = [];
    if (Array.isArray(x["entity_key"]) && x["entity_key"].length > 0)
      rules.push(t`  ${words(TEXTS.entityKey)} ${names(x["entity_key"], t`, `)}`);
    if (Array.isArray(x["external_key"]) && x["external_key"].length > 0)
      rules.push(t`  ${words(TEXTS.tableSourceKey)} ${names(x["external_key"], t` + `)}`);
    for (const g of Array.isArray(x["duplicate_keys"]) ? x["duplicate_keys"] : [])
      rules.push(t`  ${words(TEXTS.duplicateKeys)} ${names(g, t` + `)}`);
    for (const g of Array.isArray(x["together"]) ? x["together"] : [])
      rules.push(t`  ${words(TEXTS.fieldGroup)} ${names(g, t` + `)}`);
    if (tb.rule !== undefined) {
      const deps =
        tb.rule.depends_on.length > 0
          ? t` · ${words(TEXTS.dependsOn)} ${join(
              tb.rule.depends_on.map((d) => [table(d)]),
              t`, `,
            )}`
          : [];
      rules.push(
        t`  ${words(TEXTS.rule)} ${name(tb.rule.id)} v${num(tb.rule.version)} (${code(tb.rule.time_dependency, DEPENDENCY)})${deps}: ${untrusted(tb.rule.sql)}`,
      );
    }
    if (rules.length > 0) out.push(t`  ${words(TEXTS.tableRulesHead)}`, ...rules);
  }
  out.push(...warningsAndNotices(r));
  return out;
}

/**
 * A table's data profile on its header, as MCP writes it: ` · 12 rows · <range>`, and the scale
 * hint when it has one; nothing without a profile.
 */
function profileOf(tb: CatalogTables["tables"][number]): Part[] {
  if (tb.profile === undefined) return [];
  const { rows, time_range: range, scale } = tb.profile;
  const span = range === undefined ? [] : t` · ${rangeOf(tb, range)}`;
  const hint =
    scale === undefined
      ? []
      : scale.level === "large"
        ? t` · ${words(TEXTS.manyRowsHead)}${num(scale.comfortable_rows)}${words(TEXTS.manyRowsTail)}`
        : t` · ${words(TEXTS.beyondTestedHead)}${num(scale.tested_rows)}${words(TEXTS.beyondTestedTail)}`;
  return t` · ${num(rows)} ${words(rows === 1 ? TEXTS.rowWord : TEXTS.rowsWord)}${span}${hint}`;
}

/** The rounding a field's precision takes when it names none (03-data-model 10 «Precision and rounding»). */
const DEFAULT_ROUNDING = "half_up";

/**
 * One column of `saveslot slot describe`, as MCP's `slot_describe` gives it: `name | type | rules |
 * description`; the type with its unit, places as `2dp` and a rounding that is not the default; the
 * rules what is checked of a value, `-` when none.
 */
function fieldLine(f: Record<string, unknown>): Line {
  const unit = typeof f["unit"] === "string" ? t` ${untrusted(f["unit"])}` : [];
  const p = (f["precision"] ?? {}) as Record<string, unknown>;
  const rounding =
    typeof p["rounding"] === "string" && p["rounding"] !== DEFAULT_ROUNDING
      ? t` ${code(p["rounding"], ROUNDING)}`
      : [];
  const decimals =
    typeof p["scale"] === "number" ? t` ${num(p["scale"])}${words(TEXTS.decimals)}${rounding}` : [];
  const rules: Line[] = [];
  if (f["required"] === true) rules.push([words(TEXTS.required)]);
  // Bounds as the schema gives them: decimal strings, inside as stored.
  if (f["min"] !== undefined) rules.push(t`≥ ${untrusted(String(f["min"]))}`);
  if (f["max"] !== undefined) rules.push(t`≤ ${untrusted(String(f["max"]))}`);
  const values = Array.isArray(f["values"]) ? f["values"] : [];
  if (values.length > 0)
    rules.push(
      t`${words(TEXTS.oneOf)} ${join(
        values.map((v) => [untrusted(String(v))]),
        t`, `,
      )}`,
    );
  const ref = (f["ref"] ?? undefined) as Record<string, unknown> | undefined;
  if (ref !== undefined)
    rules.push(
      t`${words(TEXTS.refersTo)} ${table(String(ref["table"] ?? ""))} (${code(String(ref["target"] ?? ""), REF_TARGET)})`,
    );
  const ruled = rules.length > 0 ? join(rules, t`, `) : t`-`;
  return t`  ${name(String(f["name"] ?? ""))} | ${code(String(f["type"] ?? ""), TYPES)}${unit}${decimals} | ${ruled} | ${untrusted(String(f["description"] ?? ""))}${aliasesTogether(f["aliases"] as readonly string[] | undefined)}${labelOf(f["label"])}`;
}

/** A linked table's facts from its provider, as MCP gives them; nothing for another table. */
function providerFactsOf(tb: CatalogTables["tables"][number]): Part[] {
  const link = (tb as unknown as Record<string, unknown>)["link"] as
    | Record<string, unknown>
    | undefined;
  const f = link?.["facts"] as Record<string, unknown> | undefined;
  if (f === undefined) return [];
  if (f["unavailable"] === true) return t` · ${words(TEXTS.providerUnavailable)}`;
  const rows = typeof f["rows"] === "number" ? t`, ${words(TEXTS.providerRows(f["rows"]))}` : [];
  const span =
    typeof f["earliest"] === "string" && typeof f["latest"] === "string"
      ? t` · ${inZone(f["earliest"], tb.timezone)} ${words(TEXTS.to)} ${inZone(f["latest"], tb.timezone)}`
      : [];
  return t` · ${words(TEXTS.fromProvider)}${rows}${span} ${words(TEXTS.asItSaysNow)}`;
}

/**
 * `saveslot slot create` (06 §4.3): the slot, its schema version, its tables; the time zone and
 * where it came from when the command chose it.
 */
export function slotCreated(r: SchemaDraftResult, chosenTimezone: string | undefined): Line[] {
  const listed = r.document["tables"];
  const tables = (Array.isArray(listed) ? listed : []).map((x: unknown) => {
    const n =
      typeof x === "object" && x !== null ? (x as Record<string, unknown>)["name"] : undefined;
    return typeof n === "string" ? table(n) : untrusted(JSON.stringify(n ?? null));
  });
  const out: Line[] = [
    t`${words(TEXTS.created)} ${name(r.slot)} · ${words(TEXTS.schemaVersion)}${num(r.sv ?? r.target_sv)} · ${num(tables.length)} ${words(TEXTS.tables)} (${join(
      tables.map((p) => [p]),
      t`, `,
    )})`,
    ...viewLine(r),
  ];
  if (chosenTimezone !== undefined) {
    out.push(t`${words(TEXTS.timezoneChosen)} ${untrusted(chosenTimezone)}`);
  }
  if (r.outcome === "pending" && r.item !== undefined) {
    out.push(t`${words(TEXTS.awaitingConfirmation)} ${id(r.item.id)}`);
  }
  out.push(...warningsAndNotices(r));
  return out;
}

/** What a change of a schema targets: the slot, a table, a field of one, or a table's rule. */
export function changeTarget(x: unknown, from?: unknown): Part[] {
  const g = (x ?? {}) as Record<string, unknown>;
  // A rename's name before (04-contract-types §5.3 `SchemaChange.from`): "old → new".
  const was = typeof from === "string" ? untrusted(from) : undefined;
  if (g["slot"] === true) {
    const now = untrusted(String(g["name"] ?? ""));
    return was !== undefined ? t`slot ${was} → ${now}` : t`slot ${now}`;
  }
  const tb = untrusted(String(g["table"] ?? ""));
  if (g["field"] !== undefined) {
    const f = untrusted(String(g["field"]));
    return was !== undefined ? t`${tb}.${was} → ${f}` : t`${tb}.${f}`;
  }
  if (g["rule"] === true) return t`${tb} rule`;
  return was !== undefined ? t`${was} → ${tb}` : [tb];
}

/**
 * `saveslot slot change` (06 §4.3): the slot and the version it goes to, each change with its
 * kind and whether it takes effect without confirmation, the rows it affects; `applied` with the
 * new version, `pending` with the item to confirm.
 */
export function slotChanged(r: SchemaDraftResult): Line[] {
  const out: Line[] = [
    r.outcome === "applied"
      ? t`${words(TEXTS.changedSlot)} ${name(r.slot)} · ${words(TEXTS.schemaVersion)}${num(r.sv ?? r.target_sv)}`
      : t`${words(TEXTS.changeSubmitted)} ${name(r.slot)} · ${words(TEXTS.schemaVersion)}${num(r.target_sv)}`,
    ...viewLine(r),
  ];
  for (const c of r.changes ?? []) {
    const x = c as unknown as Record<string, unknown>;
    // Whether it loses data, whether writes in the earlier version are still taken, and how it was
    // compiled, as MCP's receipt says them (05 §6).
    const old = words(
      x["compatible_with_old_writes"] === true ? TEXTS.changeOldTaken : TEXTS.changeOldRefused,
    );
    const loses = words(x["destructive"] === true ? TEXTS.changeLoses : TEXTS.changeLosesNothing);
    const never = x["as_never_written"] === true ? t` · ${words(TEXTS.changeAsNeverWritten)}` : [];
    out.push(
      t`  ${untrusted(String(x["change"] ?? ""))} ${changeTarget(x["target"], x["from"])} · ${words(x["auto"] === true ? TEXTS.changeAuto : TEXTS.changeAwaits)} · ${old} · ${loses}${never}`,
    );
  }
  const derived = (r.impact?.derived_changed ?? []).map(
    (d) => t`${table(d.table)} ${num(d.rows)} ${words(TEXTS.rowsWord)}`,
  );
  out.push(
    t`${words(TEXTS.rowsAffected)} ${num(r.impact?.rows_affected ?? 0)}${derived.length > 0 ? t`; ${words(TEXTS.derivedChange)} ${join(derived, t`, `)}` : []}`,
  );
  if (r.superseded_draft !== undefined) {
    out.push(
      t`${words(TEXTS.supersededDraft)} ${id(r.superseded_draft)}${words(TEXTS.supersededDraftTail)}`,
    );
  }
  if (r.outcome === "pending" && r.item !== undefined) {
    out.push(
      t`${words(TEXTS.awaitingConfirmation)} ${id(r.item.id)} (${words(TEXTS.itemVersion)} ${id(r.item.item_ver)})`,
    );
  }
  const boards = r.affected_artifacts ?? [];
  if (boards.length > 0) {
    out.push(
      t`${words(TEXTS.affectedBoards)} ${join(
        boards.map((a) => t`${id(a.id)} (${untrusted(a.title)})`),
        t`, `,
      )}`,
    );
  }
  out.push(...warningsAndNotices(r));
  return out;
}
