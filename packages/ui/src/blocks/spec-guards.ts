// Lightweight runtime type guards for Spec blocks and parameter declarations.
// Keeps `@fluxvita/saveslot-artifact` as compile-time types (`import type`) in browser code so
// Zod schemas stay out of the viewer bundle (Zod 4 probes `new Function("")` once inside try/catch
// unless `z.config({ jitless: true })` is set, and keeping schemas out avoids bundling them at all).
// Drift against `BLOCK_TYPES` / `DATE_RANGE_PRESETS` is guarded by `src/spec-guards.test.ts`.

import type { Block, DateRangePreset, ParamDecl } from "@fluxvita/saveslot-artifact";

export const KNOWN_BLOCK_TYPES: ReadonlySet<string> = new Set<string>([
  "hero",
  "section",
  "stats",
  "chart",
  "table",
  "cards",
  "list",
  "timeline",
  "text",
  "callout",
  "insight",
  "goals",
  "calendar",
  "board",
  "spans",
  "funnel",
]);

export const KNOWN_PRESETS: ReadonlySet<string> = new Set<string>([
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "last_90_days",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "this_year",
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Narrow a server-validated block object to a known `Block` union member. */
export function isKnownBlock(raw: unknown): raw is Block {
  if (!isRecord(raw)) return false;
  if (typeof raw["id"] !== "string" || typeof raw["type"] !== "string") return false;
  if (!KNOWN_BLOCK_TYPES.has(raw["type"])) return false;

  switch (raw["type"]) {
    case "hero":
    case "section":
      return true;
    case "stats":
      return Array.isArray(raw["items"]);
    case "chart":
      return (
        typeof raw["kind"] === "string" && typeof raw["x"] === "string" && Array.isArray(raw["y"])
      );
    case "table":
      return Array.isArray(raw["columns"]);
    case "cards":
      return typeof raw["title_column"] === "string";
    case "list":
      return typeof raw["column"] === "string";
    case "timeline":
      return typeof raw["time_column"] === "string" && typeof raw["title_column"] === "string";
    case "text":
      return typeof raw["body"] === "string";
    case "callout":
      return typeof raw["tone"] === "string" && typeof raw["body"] === "string";
    case "insight":
      return typeof raw["body"] === "string" && Array.isArray(raw["based_on"]);
    case "goals":
      return (
        typeof raw["label_column"] === "string" &&
        typeof raw["current_column"] === "string" &&
        typeof raw["target_column"] === "string"
      );
    case "calendar":
      return typeof raw["date_column"] === "string" && typeof raw["value_column"] === "string";
    case "board":
      return typeof raw["group_column"] === "string" && typeof raw["title_column"] === "string";
    case "spans":
      return (
        typeof raw["label_column"] === "string" &&
        typeof raw["stage_column"] === "string" &&
        typeof raw["start_column"] === "string" &&
        typeof raw["end_column"] === "string"
      );
    case "funnel":
      return typeof raw["stage_column"] === "string" && typeof raw["value_column"] === "string";
    default:
      return false;
  }
}

export function isDateRangePreset(v: unknown): v is DateRangePreset {
  return typeof v === "string" && KNOWN_PRESETS.has(v);
}

/** Narrow a server-validated parameter declaration object to `ParamDecl`. */
export function isParamDecl(raw: unknown): raw is ParamDecl {
  if (!isRecord(raw)) return false;
  if (typeof raw["label"] !== "string") return false;
  if (raw["kind"] === "date_range") {
    return isDateRangePreset(raw["default"]);
  }
  if (raw["kind"] === "choice") {
    return (
      typeof raw["default"] === "string" &&
      Array.isArray(raw["options"]) &&
      raw["options"].every(
        (o) => isRecord(o) && typeof o["value"] === "string" && typeof o["label"] === "string",
      )
    );
  }
  return false;
}

/** The newest `spec_version` these components draw (12-artifacts/01-spec-format §7). */
export const KNOWN_SPEC_VERSION = 1;

/** Whether a Spec was saved by a newer version than these components draw: then nothing is drawn. */
export function specTooNew(spec: Readonly<Record<string, unknown>>): boolean {
  const v = spec["spec_version"];
  return typeof v === "number" && v > KNOWN_SPEC_VERSION;
}

/**
 * The enumerations that decide a block's kind or how it is drawn, by block type, with the values
 * these components know (12-artifacts/01-spec-format §7): a value not here makes the block show
 * "Update required". Other enumerations (`width`, a stat's `polarity`) are read as not written
 * when their value is unknown.
 */
export const DRAWING_ENUMS: Readonly<
  Record<string, Readonly<Record<string, ReadonlySet<string>>>>
> = {
  chart: {
    kind: new Set(["line", "area", "bar", "stacked_bar", "hbar", "donut", "scatter"]),
  },
  callout: { tone: new Set(["info", "success", "warning"]) },
};

/** The first enumeration of a block whose value these components do not know, as `key: value`. */
export function unknownDrawing(raw: Readonly<Record<string, unknown>>): string | undefined {
  const known = DRAWING_ENUMS[String(raw["type"])];
  if (known === undefined) return undefined;
  for (const [key, values] of Object.entries(known)) {
    const v = raw[key];
    if (typeof v === "string" && !values.has(v)) return `${key}: ${v}`;
  }
  return undefined;
}
