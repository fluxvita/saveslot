// The filters of a table's records: each one in effect is a chip that changes or drops it, and one
// is typed at a time and takes effect when it is confirmed, so what is on the screen is what the
// records were read with.

import type { FieldType, WhereOp } from "@fluxvita/saveslot-contract";
import { useEffect, useRef, useState } from "react";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { formatRecordValue, validateFilterDrafts, validWhereOpsForType } from "../record-format.ts";
import type { RecordFilter } from "../records-history.ts";

export interface FilterableField {
  readonly name: string;
  readonly label: string;
  readonly type: FieldType;
  readonly unit?: string | undefined;
  readonly enumValues?: readonly string[] | undefined;
}

type Draft = Omit<RecordFilter, "clause">;

/** What a new filter of a text field looks for: a part of the text, as few type the whole of it. */
const firstOp = (type: FieldType): WhereOp =>
  type === "text" ? "contains" : (validWhereOpsForType(type)[0] ?? "=");

const draftOf = (id: number, field: FilterableField): Draft => ({
  id,
  field: field.name,
  op: firstOp(field.type),
  value: "",
  unit: field.type === "quantity" ? (field.unit ?? "") : "",
});

/** A filter as a sentence: field, operator, value. */
export function filterText(
  filter: RecordFilter,
  field: FilterableField | undefined,
  locale: ViewerLocale,
): string {
  const s = getStrings(locale);
  const label = field?.label ?? filter.field;
  const { op, value } = filter.clause;
  if (op === "is_null") {
    return `${label} ${value === false ? s.recordsFilterNullFalse : s.recordsFilterNullTrue}`;
  }
  const text = Array.isArray(value)
    ? value.map((v) => formatRecordValue(v, locale)).join(", ")
    : field?.type === "zoned_datetime"
      ? String(value).replace("T", " ")
      : formatRecordValue(value, locale);
  return `${label} ${s.recordsWhereOpLabels[op]} ${text}`;
}

export function RecordFilters({
  fields,
  filters,
  locale,
  onChange,
}: {
  readonly fields: readonly FilterableField[];
  readonly filters: readonly RecordFilter[];
  readonly locale: ViewerLocale;
  readonly onChange: (filters: readonly RecordFilter[]) => void;
}) {
  const s = getStrings(locale);
  const t = s.browse;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [invalid, setInvalid] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLSelectElement>(null);
  const valueRef = useRef<HTMLInputElement>(null);

  const draftId = draft?.id;
  useEffect(() => {
    if (draftId !== undefined) (valueRef.current ?? fieldRef.current)?.focus();
  }, [draftId]);

  if (fields.length === 0) return null;
  const fieldMap = new Map(fields.map((f) => [f.name, f]));

  const change = (next: Partial<Draft>) => {
    setInvalid(false);
    setDraft((prev) => (prev === null ? prev : { ...prev, ...next }));
  };
  const close = () => {
    setDraft(null);
    setInvalid(false);
    addRef.current?.focus();
  };
  const confirm = () => {
    if (draft === null) return;
    const checked = validateFilterDrafts([draft], fieldMap);
    const clause = checked.ok ? checked.filters[0] : undefined;
    if (clause === undefined) {
      setInvalid(true);
      return;
    }
    const next: RecordFilter = { ...draft, clause };
    onChange(
      filters.some((f) => f.id === next.id)
        ? filters.map((f) => (f.id === next.id ? next : f))
        : [...filters, next],
    );
    close();
  };
  const drop = (id: number) => {
    if (draft?.id === id) setDraft(null);
    onChange(filters.filter((f) => f.id !== id));
    addRef.current?.focus();
  };

  return (
    <section className="wv-filters" aria-label={s.recordsFilterHeading}>
      <div className="wv-filter-chips">
        {filters.map((filter) => {
          const text = filterText(filter, fieldMap.get(filter.field), locale);
          return (
            <span key={filter.id} className="wv-filter-chip">
              <button
                type="button"
                className="wv-filter-chip-text"
                aria-label={t.editFilter(text)}
                title={text}
                onClick={() => {
                  setInvalid(false);
                  setDraft(filter);
                }}
              >
                {text}
              </button>
              <button
                type="button"
                className="wv-filter-chip-drop"
                aria-label={t.dropFilter(text)}
                onClick={() => drop(filter.id)}
              >
                <span aria-hidden="true">×</span>
              </button>
            </span>
          );
        })}
        <button
          ref={addRef}
          type="button"
          className="wv-btn wv-btn-sm"
          aria-expanded={draft !== null}
          onClick={() => {
            const first = fields.find((f) => f.type === "text") ?? fields[0];
            if (first === undefined) return;
            setInvalid(false);
            setDraft(draftOf(Math.max(0, ...filters.map((f) => f.id)) + 1, first));
          }}
        >
          {s.recordsAddFilter}
        </button>
        {filters.length > 0 && (
          <button
            type="button"
            className="wv-btn wv-btn-sm wv-btn-ghost"
            onClick={() => {
              // Before this button is gone with the filters: the focus would be lost with it.
              addRef.current?.focus();
              setDraft(null);
              onChange([]);
            }}
          >
            {s.recordsClearFilters}
          </button>
        )}
      </div>

      {draft !== null && (
        <form
          className="wv-filter-row"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            confirm();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
          }}
        >
          <select
            ref={fieldRef}
            className="wv-select wv-filter-field"
            aria-label={s.recordsFilterField}
            value={draft.field}
            onChange={(e) => {
              const field = fieldMap.get(e.target.value);
              if (field !== undefined) change(draftOf(draft.id, field));
            }}
          >
            {fields.map((f) => (
              <option key={f.name} value={f.name}>
                {f.label}
              </option>
            ))}
          </select>
          <select
            className="wv-select wv-filter-op"
            aria-label={s.recordsFilterOp}
            value={draft.op}
            onChange={(e) => {
              const op = e.target.value as WhereOp;
              change({
                op,
                value: op === "is_null" ? "true" : draft.op === "is_null" ? "" : draft.value,
              });
            }}
          >
            {validWhereOpsForType(fieldMap.get(draft.field)?.type ?? "text").map((op) => (
              <option key={op} value={op}>
                {s.recordsWhereOpLabels[op]}
              </option>
            ))}
          </select>
          <ValueInput
            draft={draft}
            field={fieldMap.get(draft.field)}
            invalid={invalid}
            locale={locale}
            inputRef={valueRef}
            onChange={change}
          />
          <button type="submit" className="wv-btn wv-btn-sm wv-btn-primary">
            {filters.some((f) => f.id === draft.id) ? t.filterSave : t.filterAdd}
          </button>
          <button type="button" className="wv-btn wv-btn-sm wv-btn-ghost" onClick={close}>
            {s.cancel}
          </button>
        </form>
      )}

      {invalid && (
        <p className="wv-filter-error" role="alert">
          {s.recordsFilterInvalid}
        </p>
      )}
    </section>
  );
}

function ValueInput({
  draft,
  field,
  invalid,
  locale,
  inputRef,
  onChange,
}: {
  readonly draft: Draft;
  readonly field: FilterableField | undefined;
  readonly invalid: boolean;
  readonly locale: ViewerLocale;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly onChange: (next: Partial<Draft>) => void;
}) {
  const s = getStrings(locale);
  const choices: readonly (readonly [string, string])[] | undefined =
    draft.op === "is_null"
      ? [
          ["true", s.recordsFilterNullTrue],
          ["false", s.recordsFilterNullFalse],
        ]
      : field?.type === "boolean"
        ? [
            ["", "—"],
            ["true", s.yes],
            ["false", s.no],
          ]
        : field?.enumValues !== undefined && field.enumValues.length > 0 && draft.op !== "in"
          ? [["", "—"], ...field.enumValues.map((v) => [v, v] as const)]
          : undefined;
  const shared = {
    "aria-label": s.recordsFilterValue,
    "aria-invalid": invalid || undefined,
    value: draft.value,
  };
  const cls = `wv-filter-val${invalid ? " is-invalid" : ""}`;
  if (choices !== undefined) {
    return (
      <select
        {...shared}
        className={`wv-select ${cls}`}
        onChange={(e) => onChange({ value: e.target.value })}
      >
        {choices.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    );
  }
  const noUnit = invalid && draft.unit.trim() === "";
  return (
    <>
      <input
        {...shared}
        ref={inputRef}
        type={
          field?.type === "date"
            ? "date"
            : // Without an offset: read in the time zone of the table, as its values are shown.
              field?.type === "zoned_datetime"
              ? "datetime-local"
              : "text"
        }
        // Seconds too: `=` finds a value only by the whole of it.
        step={field?.type === "zoned_datetime" ? 1 : undefined}
        className={`wv-input ${cls}`}
        placeholder={draft.op === "in" ? s.recordsFilterValueListHint : s.recordsFilterValue}
        onChange={(e) => onChange({ value: e.target.value })}
      />
      {field?.type === "quantity" && (
        <input
          type="text"
          className={`wv-input wv-filter-unit${noUnit ? " is-invalid" : ""}`}
          aria-label={s.recordsFilterUnit}
          aria-invalid={noUnit || undefined}
          placeholder={field.unit ?? s.recordsFilterUnit}
          value={draft.unit}
          onChange={(e) => onChange({ unit: e.target.value })}
        />
      )}
    </>
  );
}
