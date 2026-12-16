// The parameters of an evaluation (12-artifacts/03-evaluation «Parameters»; 01-spec-format
// «Parameters»): each value given is checked against the Spec, those not given take their default,
// a date range becomes its first and last day (both included) in the slot's time zone at the
// evaluation instant, and each query's `args` become its positional parameters.

import type { ArtifactSpec, DateRangePreset, ParamDecl, QueryDecl } from "./schema.ts";

/** A parameter as an evaluation used it (04-contract-types §10.4 `ResolvedParam`). */
export type ResolvedParam =
  | { kind: "choice"; value: string }
  | { kind: "date_range"; preset?: DateRangePreset; from: string; to: string };

/** Why a value given is refused: `invalid_argument`, at `param` (`params/<name>`). */
export interface ParamRefusal {
  param: string;
  reason: "unknown" | "malformed" | "not_offered" | "too_long";
}

export type ResolvedParams =
  | { ok: true; params: Record<string, ResolvedParam> }
  | { ok: false; refusal: ParamRefusal };

const ISO_DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const DAY_MS = 86_400_000;

/** A date's day number (days since 1970-01-01), or undefined when it is not a calendar date. */
function dayOf(date: string): number | undefined {
  const m = ISO_DATE.exec(date);
  if (m === null) return undefined;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const back = new Date(ms).toISOString().slice(0, 10);
  return back === date ? ms / DAY_MS : undefined;
}
const dateOf = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The calendar date at instant `at` in time zone `timezone` (an IANA name). */
export function localDate(at: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(at));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * A preset's first and last day, both included, given today's date in the slot's time zone. A week
 * starts on Monday, as restricted SQL's `date_trunc('week', …)`. `this_week`, `this_month` and
 * `this_year` are the whole calendar period, today in it; `last_week` and `last_month` the whole
 * one before; `last_N_days` ends today.
 */
export function presetRange(preset: DateRangePreset, today: string): { from: string; to: string } {
  const d = dayOf(today);
  if (d === undefined) throw new Error(`not a date: ${today}`);
  const [y, m] = today.split("-").map(Number) as [number, number];
  // 1970-01-01 was a Thursday: Monday is 0.
  const weekday = (d + 3) % 7;
  const monthStart = (year: number, month: number) => Date.UTC(year, month - 1, 1) / DAY_MS;
  const span = (from: number, to: number) => ({ from: dateOf(from), to: dateOf(to) });
  switch (preset) {
    case "today":
      return span(d, d);
    case "yesterday":
      return span(d - 1, d - 1);
    case "last_7_days":
      return span(d - 6, d);
    case "last_30_days":
      return span(d - 29, d);
    case "last_90_days":
      return span(d - 89, d);
    case "this_week":
      return span(d - weekday, d - weekday + 6);
    case "last_week":
      return span(d - weekday - 7, d - weekday - 1);
    case "this_month":
      return span(monthStart(y, m), monthStart(y, m + 1) - 1);
    case "last_month":
      return span(monthStart(y, m - 1), monthStart(y, m) - 1);
    case "this_year":
      return span(monthStart(y, 1), monthStart(y + 1, 1) - 1);
  }
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** One parameter's value: the one given, checked, or its default. */
function resolveOne(
  name: string,
  decl: ParamDecl,
  given: unknown,
  today: string,
): ResolvedParam | ParamRefusal {
  const refuse = (reason: ParamRefusal["reason"]): ParamRefusal => ({
    param: `params/${name}`,
    reason,
  });
  if (decl.kind === "choice") {
    if (given === undefined) return { kind: "choice", value: decl.default };
    if (typeof given !== "string" || !given.isWellFormed()) return refuse("malformed");
    // Compared in NFC, as text written is (the Spec's own strings are NFC: 01-spec-format §6).
    const value = given.normalize("NFC");
    if (!decl.options.some((o) => o.value === value)) return refuse("not_offered");
    return { kind: "choice", value };
  }
  const offered = new Set<DateRangePreset>([decl.default, ...(decl.presets ?? [])]);
  const preset = (p: DateRangePreset): ResolvedParam => ({
    kind: "date_range",
    preset: p,
    ...presetRange(p, today),
  });
  if (given === undefined) return preset(decl.default);
  if (!isObj(given)) return refuse("malformed");
  const keys = Object.keys(given).sort().join(",");
  if (keys === "preset") {
    const p = given["preset"];
    if (typeof p !== "string" || !offered.has(p as DateRangePreset)) return refuse("not_offered");
    return preset(p as DateRangePreset);
  }
  if (keys === "from,to") {
    if (decl.custom !== true) return refuse("not_offered");
    const from = given["from"];
    const to = given["to"];
    const a = typeof from === "string" ? dayOf(from) : undefined;
    const z = typeof to === "string" ? dayOf(to) : undefined;
    if (a === undefined || z === undefined || a > z) return refuse("malformed");
    if (z - a + 1 > (decl.max_days ?? 0)) return refuse("too_long");
    return { kind: "date_range", from: from as string, to: to as string };
  }
  return refuse("malformed");
}

/**
 * The parameters of one evaluation: `given` checked against the Spec (a name not declared, a
 * choice not offered, a preset not offered, a custom range when none is allowed or over
 * `max_days`: refused), the rest their default; dates in `timezone` at instant `at`.
 */
export function resolveParams(
  spec: ArtifactSpec,
  given: unknown,
  o: { readonly timezone: string; readonly at: string },
): ResolvedParams {
  const decls: Record<string, ParamDecl> = (spec.params ?? {}) as Record<string, ParamDecl>;
  if (given !== undefined && !isObj(given))
    return { ok: false, refusal: { param: "params", reason: "malformed" } };
  for (const name of Object.keys(given ?? {}))
    if (!Object.hasOwn(decls, name))
      return { ok: false, refusal: { param: `params/${name}`, reason: "unknown" } };
  const today = localDate(o.at, o.timezone);
  const params: Record<string, ResolvedParam> = {};
  for (const [name, decl] of Object.entries(decls)) {
    const r = resolveOne(name, decl, (given as Record<string, unknown> | undefined)?.[name], today);
    if ("param" in r) return { ok: false, refusal: r };
    params[name] = r;
  }
  return { ok: true, params };
}

/** Whether every parameter is at its default (the condition of `stale` and of writing `health`). */
export function atDefaults(spec: ArtifactSpec, params: Record<string, ResolvedParam>): boolean {
  for (const [name, decl] of Object.entries((spec.params ?? {}) as Record<string, ParamDecl>)) {
    const p = params[name];
    if (p === undefined) return false;
    if (
      decl.kind === "choice"
        ? p.kind !== "choice" || p.value !== decl.default
        : p.kind !== "date_range" || p.preset !== decl.default
    )
      return false;
  }
  return true;
}

/**
 * A query's positional parameters from its `args`, in order: a choice's value (an `integer` one as
 * a number when it is a safe integer), a date range's `from` or `to` as a date, or the constant.
 */
export function queryArgs(
  spec: ArtifactSpec,
  query: QueryDecl,
  params: Record<string, ResolvedParam>,
): (string | number | boolean | null)[] {
  const decls: Record<string, ParamDecl> = (spec.params ?? {}) as Record<string, ParamDecl>;
  return (query.args ?? []).map((a) => {
    if (!isObj(a)) return a as string | number | boolean | null;
    const name = a["param"] as string;
    const p = params[name];
    if (p === undefined) throw new Error(`no value for parameter ${name}`);
    if (p.kind === "date_range") return a["part"] === "to" ? p.to : p.from;
    const decl = decls[name];
    if (decl?.kind === "choice" && decl.value_type === "integer") {
      const n = Number(p.value);
      return Number.isSafeInteger(n) ? n : p.value;
    }
    return p.value;
  });
}

/** Why a parameter written in a query string is refused: `invalid_argument`, at `param` (`p.<name>`). */
export interface QueryParamRefusal {
  param: string;
  reason: "unknown" | "malformed";
}

/**
 * The parameters written in a query string as `p.<name>` (05-surfaces «Endpoints», `GET
 * /v1/artifacts/{id}`), already percent-decoded, as the values an evaluation's request body would
 * give: read by each parameter's kind in the Spec. A choice's value is the text itself; a date
 * range's is a preset's name, or `<from>..<to>` with a date at each end. A name the Spec does not
 * declare is refused as an evaluation refuses it (`unknown`). Whatever else a value must be (a
 * choice offered, a preset offered, `from` not after `to`, `max_days`) is `resolveParams`'s, with
 * the same refusals; a refusal there at `params/<name>` is `p.<name>` here (`queryParamName`).
 */
export function paramsFromQuery(
  spec: ArtifactSpec,
  texts: Readonly<Record<string, string>>,
): { ok: true; params: Record<string, unknown> } | { ok: false; refusal: QueryParamRefusal } {
  const decls: Record<string, ParamDecl> = (spec.params ?? {}) as Record<string, ParamDecl>;
  const params: Record<string, unknown> = {};
  const refuse = (name: string, reason: QueryParamRefusal["reason"]) => ({
    ok: false as const,
    refusal: { param: `p.${name}`, reason },
  });
  // Every name first, as `resolveParams` checks a body's: one the Spec does not declare is refused
  // before any value is read.
  for (const name of Object.keys(texts)) {
    if (!Object.hasOwn(decls, name)) return refuse(name, "unknown");
  }
  for (const [name, text] of Object.entries(texts)) {
    const decl = decls[name] as ParamDecl;
    if (decl.kind === "choice") {
      params[name] = text;
      continue;
    }
    const at = text.indexOf("..");
    if (at < 0) {
      params[name] = { preset: text };
      continue;
    }
    const from = text.slice(0, at);
    const to = text.slice(at + 2);
    if (dayOf(from) === undefined || dayOf(to) === undefined) return refuse(name, "malformed");
    params[name] = { from, to };
  }
  return { ok: true, params };
}

/** A refusal's parameter at `params/<name>` as the query string names it: `p.<name>`. */
export const queryParamName = (param: string): string =>
  param.startsWith("params/") ? `p.${param.slice("params/".length)}` : param;
