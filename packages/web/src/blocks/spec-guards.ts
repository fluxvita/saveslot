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

function isDateRangePreset(v: unknown): v is DateRangePreset {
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
