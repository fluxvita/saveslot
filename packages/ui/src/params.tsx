// The parameter bar and the data's time with its refresh (12-artifacts/01-spec-format §3): the
// parameters a Spec declares, as controls, and the instant the evaluation shown was made. They emit
// the parameters chosen and a refresh; they evaluate nothing.

import type { ParamDecl } from "@fluxvita/saveslot-artifact";
import type { DateRangePreset, DateStr, ParamValue } from "@fluxvita/saveslot-contract";
import { useId, useMemo, useState } from "react";
import { usePhase, useShown } from "./blocks/ArrivalMarks.tsx";
import type { ShownEvaluation } from "./blocks/outcome.ts";
import { isDateRangePreset, isParamDecl, specTooNew } from "./blocks/spec-guards.ts";
import {
  formatInstantFull,
  formatInstantShort,
  formatTimeOnly,
  formatValue,
  getStrings,
  normalizeLocale,
  presetLabels,
  type ViewerLocale,
} from "./i18n.ts";
import { CalendarIcon, ChevronDownIcon, RefreshIcon } from "./icons.tsx";

interface CustomDraft {
  readonly from: string;
  readonly to: string;
  readonly error?: string;
}

/**
 * The parameters a Spec declares that the bar shows: the first three, in their order, each with its
 * declaration, or only its label when its kind is one these components do not know (12-artifacts/
 * 01-spec-format §7: shown, not changeable, left out of the values emitted). None when the Spec is
 * newer than these components draw.
 */
export function paramsDeclared(
  spec: Record<string, unknown>,
): readonly (readonly [string, ParamDecl | { readonly label: string }])[] {
  const raw = spec["params"];
  if (specTooNew(spec) || typeof raw !== "object" || raw === null || Array.isArray(raw)) return [];
  const out: [string, ParamDecl | { readonly label: string }][] = [];
  for (const [key, val] of Object.entries(raw)) {
    if (isParamDecl(val)) out.push([key, val]);
    else if (
      typeof val === "object" &&
      val !== null &&
      typeof (val as { label?: unknown }).label === "string"
    )
      out.push([key, { label: (val as { label: string }).label }]);
  }
  return out.slice(0, 3);
}

/** The parameters the bar shows whose kind these components know: those it emits values of. */
export function paramsShown(
  spec: Record<string, unknown>,
): readonly (readonly [string, ParamDecl])[] {
  return paramsDeclared(spec).filter((e): e is readonly [string, ParamDecl] => "kind" in e[1]);
}

function isDateStr(v: string): v is DateStr {
  return /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function dayDiffInclusive(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00Z`).getTime();
  const b = new Date(`${to}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN;
  return Math.round((b - a) / 86_400_000) + 1;
}

/**
 * Each shown parameter's value: the one chosen (`chosen`), else the one the evaluation resolved,
 * else its default.
 */
export function currentParams(
  shown: readonly (readonly [string, ParamDecl])[],
  chosen: Readonly<Record<string, ParamValue>> | undefined,
  evaluation: ShownEvaluation | null,
): Record<string, ParamValue> {
  const map: Record<string, ParamValue> = {};
  for (const [key, decl] of shown) {
    const explicit = chosen?.[key];
    if (explicit !== undefined) {
      map[key] = explicit;
      continue;
    }
    const resolved = evaluation?.params?.[key];
    if (decl.kind === "date_range") {
      if (resolved?.kind === "date_range") {
        map[key] =
          resolved.preset !== undefined
            ? { preset: resolved.preset }
            : { from: resolved.from, to: resolved.to };
      } else {
        map[key] = { preset: decl.default };
      }
    } else {
      map[key] = resolved?.kind === "choice" ? resolved.value : decl.default;
    }
  }
  return map;
}

/**
 * The parameter bar: a control for each parameter the Spec declares (the first three). A choice
 * emits `onChange` with every shown parameter's value; a custom date range is checked (its order,
 * `max_days`) before it is emitted. Give it a new `key` to drop the ranges being typed.
 */
export function ParamsBar({
  spec,
  evaluation,
  chosen,
  locale: given,
  onChange,
}: {
  readonly spec: Record<string, unknown>;
  readonly evaluation: ShownEvaluation | null;
  /** The values chosen so far (absent: none, each shows the evaluation's or its default). */
  readonly chosen?: Readonly<Record<string, ParamValue>>;
  readonly locale: ViewerLocale;
  readonly onChange: (params: Record<string, ParamValue>) => void;
}) {
  // A locale the components do not have (a host's mistake) is English.
  const locale = normalizeLocale(given);
  const s = getStrings(locale);
  const labels = presetLabels(locale);
  const declared = useMemo(() => paramsDeclared(spec), [spec]);
  const paramEntries = useMemo(() => paramsShown(spec), [spec]);
  const currentParamMap = useMemo(
    () => currentParams(paramEntries, chosen, evaluation),
    [paramEntries, chosen, evaluation],
  );
  const [customOpen, setCustomOpen] = useState<Record<string, CustomDraft>>({});
  // Controls are named by their place, never by a key the Spec wrote (no user content in `id`).
  const baseId = useId();
  const update = (key: string, value: ParamValue) => onChange({ ...currentParamMap, [key]: value });
  if (declared.length === 0) return null;
  return (
    <section className="wv-params-row" aria-label={s.paramsAria}>
      {declared.map(([key, declaredAs], index) => {
        // A kind these components do not know: its label, no control, no value.
        if (!("kind" in declaredAs)) {
          return (
            <div key={key} className="wv-param-chip is-unknown">
              <span className="wv-param-lbl">{declaredAs.label}</span>
            </div>
          );
        }
        const decl = declaredAs;
        const val = currentParamMap[key];
        const resolved = evaluation?.params?.[key];

        if (decl.kind === "date_range") {
          const offeredPresets: DateRangePreset[] = [decl.default];
          // A preset these components do not know is not offered (12-artifacts/01-spec-format §7).
          for (const p of decl.presets ?? []) {
            if (isDateRangePreset(p) && !offeredPresets.includes(p)) offeredPresets.push(p);
          }
          const isCustomSelected =
            customOpen[key] !== undefined ||
            (typeof val === "object" && val !== null && "from" in val);
          const selectValue = isCustomSelected
            ? "__custom__"
            : typeof val === "object" && val !== null && "preset" in val
              ? val.preset
              : decl.default;
          const draftCustom = customOpen[key];
          const resolvedDates =
            resolved?.kind === "date_range"
              ? `${formatValue(resolved.from, { name: "from", type: "date" }, { locale })} – ${formatValue(resolved.to, { name: "to", type: "date" }, { locale })}`
              : undefined;
          // The range shown may still be one of those: the list then says its dates, not the name
          // of another range, and each range it offers can be chosen.
          const unknownSelected = !isCustomSelected && !isDateRangePreset(selectValue);
          // Its only name, so with the years when it is over two; none while the evaluation shown
          // is still of the range before.
          const unknownDates =
            resolved?.kind !== "date_range" || resolved.preset !== selectValue
              ? "—"
              : resolved.from.slice(0, 4) === resolved.to.slice(0, 4)
                ? resolvedDates
                : `${resolved.from} – ${resolved.to}`;

          return (
            <div key={key} className="wv-param-chip">
              <CalendarIcon className="wv-param-icon" />
              <label htmlFor={`${baseId}-p${index}`} className="wv-param-lbl">
                {decl.label}
              </label>
              <div className="wv-select-wrap">
                <select
                  id={`${baseId}-p${index}`}
                  className="wv-param-select"
                  value={selectValue}
                  onChange={(e) => {
                    const chosen = e.target.value;
                    if (chosen === "__custom__") {
                      const initFrom =
                        resolved?.kind === "date_range"
                          ? resolved.from
                          : new Date().toISOString().slice(0, 10);
                      const initTo =
                        resolved?.kind === "date_range"
                          ? resolved.to
                          : new Date().toISOString().slice(0, 10);
                      setCustomOpen((prev) => ({
                        ...prev,
                        [key]: { from: initFrom, to: initTo },
                      }));
                      return;
                    }
                    setCustomOpen((prev) => {
                      const copy = { ...prev };
                      delete copy[key];
                      return copy;
                    });
                    const matched = offeredPresets.find((p) => p === chosen);
                    if (matched !== undefined) {
                      update(key, { preset: matched });
                    }
                  }}
                >
                  {unknownSelected && (
                    <option value={selectValue} disabled>
                      {unknownDates}
                    </option>
                  )}
                  {offeredPresets.map((p) => (
                    <option key={p} value={p}>
                      {labels[p]}
                    </option>
                  ))}
                  {decl.custom === true && <option value="__custom__">{s.customRange}</option>}
                </select>
                <ChevronDownIcon className="wv-select-chevron" />
              </div>

              {draftCustom !== undefined ? (
                <span className="wv-custom-range">
                  <input
                    type="date"
                    className="wv-date-input"
                    value={draftCustom.from}
                    onChange={(e) =>
                      setCustomOpen((prev) => ({
                        ...prev,
                        [key]: { from: e.target.value, to: draftCustom.to },
                      }))
                    }
                  />
                  <span>—</span>
                  <input
                    type="date"
                    className="wv-date-input"
                    value={draftCustom.to}
                    onChange={(e) =>
                      setCustomOpen((prev) => ({
                        ...prev,
                        [key]: { from: draftCustom.from, to: e.target.value },
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="wv-btn wv-btn-sm wv-btn-primary"
                    onClick={() => {
                      const fromStr = draftCustom.from;
                      const toStr = draftCustom.to;
                      const days = dayDiffInclusive(fromStr, toStr);
                      if (
                        !isDateStr(fromStr) ||
                        !isDateStr(toStr) ||
                        !Number.isFinite(days) ||
                        days < 1
                      ) {
                        setCustomOpen((prev) => ({
                          ...prev,
                          [key]: { ...draftCustom, error: s.rangeInvalidOrder },
                        }));
                        return;
                      }
                      const maxDays = decl.max_days;
                      if (maxDays !== undefined && days > maxDays) {
                        setCustomOpen((prev) => ({
                          ...prev,
                          [key]: { ...draftCustom, error: s.rangeTooLong(maxDays) },
                        }));
                        return;
                      }
                      setCustomOpen((prev) => ({
                        ...prev,
                        [key]: { from: fromStr, to: toStr },
                      }));
                      update(key, { from: fromStr, to: toStr });
                    }}
                  >
                    {s.applyRange}
                  </button>
                  {draftCustom.error !== undefined && (
                    <span className="td-bad">{draftCustom.error}</span>
                  )}
                </span>
              ) : resolvedDates !== undefined && !unknownSelected ? (
                <span className="wv-param-dates num">{resolvedDates}</span>
              ) : null}
            </div>
          );
        }

        const choiceVal = typeof val === "string" ? val : decl.default;
        return (
          <div key={key} className="wv-param-chip">
            <label htmlFor={`${baseId}-p${index}`} className="wv-param-lbl">
              {decl.label}
            </label>
            <div className="wv-select-wrap">
              <select
                id={`${baseId}-p${index}`}
                className="wv-param-select"
                value={choiceVal}
                onChange={(e) => update(key, e.target.value)}
              >
                {decl.options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDownIcon className="wv-select-chevron" />
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** When the tables the page uses last changed, with its year when that is not the evaluation's. */
function TablesChanged({
  evaluation,
  locale,
}: {
  readonly evaluation: ShownEvaluation;
  readonly locale: ViewerLocale;
}) {
  // Not given with a shared Artifact.
  if (!("tables_changed_at" in evaluation)) return null;
  const at = evaluation.tables_changed_at;
  if (at === undefined) return null;
  const linked = Object.values(evaluation.queries).some(
    (q) => q.status === "ok" && q.linked !== undefined,
  );
  const includeYear = new Date(at).getFullYear() !== new Date(evaluation.at).getFullYear();
  return (
    <span title={formatInstantFull(at, locale)}>
      {getStrings(locale).tablesChanged(formatInstantShort(at, locale, { includeYear }), linked)}
    </span>
  );
}

/**
 * The instant the evaluation shown was made, or that a refresh found nothing new (`unchangedAt`),
 * or for a moment that new data came in, when the tables it read last changed, and a refresh button, which emits `onRefresh`.
 */
export function Freshness({
  evaluation,
  unchangedAt,
  refreshing,
  locale: given,
  onRefresh,
}: {
  readonly evaluation: ShownEvaluation | null;
  /** When a refresh last found the data unchanged; absent: show the evaluation's instant. */
  readonly unchangedAt?: Date;
  /** A refresh in progress: the button is disabled and spins. */
  readonly refreshing: boolean;
  readonly locale: ViewerLocale;
  readonly onRefresh: () => void;
}) {
  // A locale the components do not have (a host's mistake) is English.
  const locale = normalizeLocale(given);
  const s = getStrings(locale);
  const updated = usePhase(useShown(evaluation)) !== undefined;
  return (
    <div className="wv-freshness-row">
      <span className="wv-freshness-meta num">
        {updated ? (
          <span className="wv-uptodate-pill">
            <span className="ss-lamp ok" />
            <span>{s.justUpdated}</span>
          </span>
        ) : unchangedAt !== undefined ? (
          <span className="wv-uptodate-pill">
            <span className="ss-lamp ok" />
            <span>
              {s.unchangedBadge} · {formatTimeOnly(unchangedAt, locale)}
            </span>
          </span>
        ) : evaluation !== null ? (
          <span title={formatInstantFull(evaluation.at, locale)}>
            {s.dataAsOf(formatInstantShort(evaluation.at, locale))}
          </span>
        ) : null}
        {evaluation !== null ? <TablesChanged evaluation={evaluation} locale={locale} /> : null}
      </span>

      <button
        type="button"
        className="wv-icon-btn"
        aria-label={s.refreshNow}
        title={s.refreshNow}
        disabled={refreshing}
        onClick={onRefresh}
      >
        <RefreshIcon className={refreshing ? "wv-spin" : undefined} />
      </button>
    </div>
  );
}
