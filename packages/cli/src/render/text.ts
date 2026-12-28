// The parts a CLI text is made of (06-cli §6.1, §6.4). A line is a list of parts; a part is either
// saveslot's own (its wording, and a value of a restricted shape that has been checked) or
// untrusted (everything else, written as ../untrusted.ts says).
//
// Outside the boundary only, each checked by its shape, never trusted by the field it came from:
// IDs as the kernel writes them, versions, paging handles, deletion confirmation handles, slot /
// table / field names as the spec allows them (07-schema-evolution «Names»), profile names as 06 §2
// allows them, a device sign-in's user code, canonical decimal numbers where the renderer says a
// number stands, JSON numbers, booleans and null, UTC moments the service recorded, and contract
// codes from a set the renderer gives. A value of another shape goes inside, whatever it looks
// like. The strings of a stored value always go inside, even when they look like an ID (the
// renderer puts them in with `untrusted`, not with a shape).
//
// The values of a row `query` and `history --as-of` read are one part, `cells` (06 §6.4, as
// 05-surfaces «Per-row boundary»): tagged, one boundary for the row, each value written as `--json`
// writes it, ` | ` between them, and a line of column names that only the tagged output has;
// otherwise the fields and their values as every other value is written. A row with a value left
// out has a `cells` part for each run of values next to each other, in an `either`.

import { VIEWER_LINK, VIEWER_PATH } from "@fluxvita/saveslot-client";
import type { Static } from "../texts.ts";
import {
  cutCodePoints,
  type Draw,
  drawNumber,
  escapeUntrusted,
  inEscapedSet,
  jsonText,
  type UntrustedMode,
  wrapEscaped,
} from "../untrusted.ts";

declare const madeHere: unique symbol;
/**
 * A part of a text. Only this file makes one (the brand's key is a symbol of this module alone):
 * an object written elsewhere with the same fields is no Part, so nothing can stand as saveslot's
 * own words without going through `words`, `t` or a shape check.
 */
export type Part = (
  | { readonly kind: "own"; readonly text: string }
  | { readonly kind: "untrusted"; readonly text: string }
  | { readonly kind: "cells"; readonly text: string; readonly otherwise: readonly Part[] }
  | { readonly kind: "taggedOnly"; readonly text: "" }
  | {
      readonly kind: "either";
      readonly tagged: readonly Part[];
      readonly otherwise: readonly Part[];
    }
) & { readonly [madeHere]: true };
export type Line = readonly Part[];

const own = (text: string): Part => ({ kind: "own", text }) as Part;
/**
 * saveslot's own static wording: a `Static` text, which only ../texts.ts can make. A string made
 * at run time cannot be passed here (it is no `Static`): it goes in with `untrusted`, or through a
 * shape check below.
 */
export const words = (text: Static): Part => own(text);
/** A value from outside saveslot's own wording: written inside the boundary. */
export const untrusted = (text: string): Part => ({ kind: "untrusted", text }) as Part;

/** A cell's value as JSON holds it (05-surfaces «Per-row boundary»): a quantity as "number unit". */
function cellValue(v: unknown): unknown {
  if (v === undefined) return null;
  if (
    typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    Object.hasOwn(v, "value") &&
    Object.hasOwn(v, "unit")
  ) {
    const { value, unit } = v as { value: unknown; unit: unknown };
    if ((typeof value === "string" || typeof value === "number") && typeof unit === "string") {
      return `${String(value)} ${unit}`;
    }
  }
  return v;
}

/**
 * The values of one read row, or those next to each other when it leaves a field out (06 §6.4;
 * 05-surfaces «Per-row boundary»): tagged, one boundary,
 * each value as `--json` writes it (the escape set as `\uXXXX`, so nothing in a value can make a
 * cell, a row or a tag), ` | ` between them; written as `otherwise` in every other mode.
 */
export const cells = (values: readonly unknown[], otherwise: readonly Part[]): Part =>
  ({
    kind: "cells",
    text: values.map((v) => jsonText(cellValue(v))).join(" | "),
    otherwise: [...otherwise],
  }) as unknown as Part;

/**
 * Parts the tagged output writes one way and every other mode another: a row's values under the
 * read's columns, some of them not given (tagged), and the same by their fields (otherwise).
 */
export const either = (tagged: readonly Part[], otherwise: readonly Part[]): Part =>
  ({ kind: "either", tagged: [...tagged], otherwise: [...otherwise] }) as unknown as Part;

/** A line only the tagged output has (the names of the columns of a row's cells). */
export const taggedOnly = (line: Line): Part[] => [
  { kind: "taggedOnly", text: "" } as Part,
  ...line,
];

const CROCKFORD = "[0-9A-HJKMNP-TV-Z]";
const SEQ = "(?:0|[1-9][0-9]{0,15})";
const SHAPES = {
  // IDs as the kernel writes them; versions; item versions.
  id: new RegExp(
    `^(?:(?:tn|u|ci|r|e)_${CROCKFORD}{26}|(?:sl|s|pi|d|rd|ar|cf|sh|in)_${CROCKFORD}{16}|[vh]${SEQ}\\.${SEQ}|iv_${CROCKFORD}{16}\\.${SEQ}\\.${SEQ})$`,
  ),
  // A paging handle as the service signs it.
  handle: /^cur_[A-Za-z0-9_-]{1,1024}\.[A-Za-z0-9_-]{43}$/,
  // A deletion's confirmation handle as the service signs it (04-contract «delete»).
  confirm: /^dc_[A-Za-z0-9_-]{1,16384}\.[A-Za-z0-9_-]{43}$/,
  // Slot, table and field names: a letter, then letters, digits, underscores; at most 63.
  name: /^[A-Za-z][A-Za-z0-9_]{0,62}$/,
  // A profile's name (06 §2): 1 to 32 of a-z, 0-9 and -, not starting with -.
  profile: /^[a-z0-9][a-z0-9-]{0,31}$/,
  // A device sign-in's user code as `saveslot login` takes it: XXXX-XXXX of capitals.
  userCode: /^[A-Z]{4}-[A-Z]{4}$/,
  // An Artifact's revision token as the service makes it: `<rev>.<restore count>` (04-contract-types
  // §10.1), passed back as `--base-rev`.
  revToken: /^[1-9][0-9]{0,15}\.(?:0|[1-9][0-9]{0,15})$/,
  // A qualified table name.
  table: /^[A-Za-z][A-Za-z0-9_]{0,62}(?:\.[A-Za-z][A-Za-z0-9_]{0,62})?$/,
  // Canonical decimal text.
  number: /^-?(?:0|[1-9][0-9]{0,30})(?:\.[0-9]{0,29}[1-9])?$/,
  // A UTC moment as the service records it.
  time: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z$/,
} as const;

/** `v` outside the boundary when it has `shape`, inside otherwise. */
function shaped(ok: boolean, v: string): Part {
  return ok ? own(v) : untrusted(v);
}

export const id = (v: string): Part => shaped(SHAPES.id.test(v), v);

/**
 * A receipt's link to the viewer's page of what it touched (05-surfaces §6 «The link in a
 * receipt»): `View: <link>`, or in local mode, from its `path`, `View: saveslot open <path>`. None
 * when it has neither, or one not of its shape (the rule the server checks its base by at start).
 */
export function viewLine(r: { readonly link?: unknown; readonly path?: unknown }): Line[] {
  if (typeof r.link === "string" && VIEWER_LINK.test(r.link)) return [t`View: ${own(r.link)}`];
  if (typeof r.path === "string" && VIEWER_PATH.test(r.path))
    return [t`View: saveslot open ${own(r.path)}`];
  return [];
}

export const handle = (v: string): Part => shaped(SHAPES.handle.test(v), v);
export const confirmHandle = (v: string): Part => shaped(SHAPES.confirm.test(v), v);
export const name = (v: string): Part => shaped(SHAPES.name.test(v), v);
export const table = (v: string): Part => shaped(SHAPES.table.test(v), v);
export const profile = (v: string): Part => shaped(SHAPES.profile.test(v), v);
export const userCode = (v: string): Part => shaped(SHAPES.userCode.test(v), v);
export const revToken = (v: string): Part => shaped(SHAPES.revToken.test(v), v);
export const time = (v: string): Part =>
  shaped(SHAPES.time.test(v) && !Number.isNaN(Date.parse(v)), v);
/** A moment as a wall clock shows it, `YYYY-MM-DD HH:mm`: made from a recorded moment here. */
export const localTime = (v: string): Part =>
  shaped(/^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}$/.test(v), v);
/**
 * A moment the service recorded, as the slot's wall clock shows it (`YYYY-MM-DD HH:mm`, as MCP
 * shows it, 05 §4.1); as recorded when the zone or the moment is not one this can read.
 */
export function inZone(x: unknown, zone: unknown): Part {
  const at = typeof x === "string" ? Date.parse(x) : Number.NaN;
  if (typeof zone !== "string" || Number.isNaN(at)) return time(String(x ?? ""));
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(at);
    const get = (k: string) => parts.find((p) => p.type === k)?.value ?? "";
    return localTime(
      `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`,
    );
  } catch {
    return time(String(x ?? ""));
  }
}

/** A business time the service computed: a date or a UTC moment; inside when it is neither. */
export const bizTime = (v: string): Part =>
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? own(v) : time(v);
/** A number: a JSON number as written, or canonical decimal text. */
export const num = (v: number | string): Part =>
  typeof v === "number" ? shaped(Number.isFinite(v), String(v)) : shaped(SHAPES.number.test(v), v);
/** A contract code, outside only when it is one of `allowed` (looked up by Set, never by object). */
export const code = (v: string, allowed: ReadonlySet<string>): Part => shaped(allowed.has(v), v);

/**
 * Whether a text of saveslot's making can be shown as it is, outside the boundary: no character
 * the boundary writes escaped (line ends and the corner brackets among them), and neither the
 * escape nor `<`, which its writing gives a meaning to, so that it cannot pass for its marks.
 */
export const showable = (s: string): boolean =>
  Array.from(s).every((c) => !inEscapedSet(c) && c !== "\\" && c !== "<");

/** One argument as a POSIX shell reads it back: bare when it is plain, single-quoted otherwise. */
export function shellWord(s: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s)) return s;
  return `'${s.replaceAll("'", `'"'"'`)}'`;
}

/**
 * A command line of saveslot's making, to paste into a shell (06-cli §3.2): each argument as the
 * shell reads it back. Outside the boundary only when `showable` (pasted, the boundary's marks
 * would be part of the command); inside otherwise.
 */
export function shellLine(argv: readonly string[]): Part {
  const text = argv.map(shellWord).join(" ");
  return shaped(showable(text), text);
}

/** Text of saveslot's making to paste (a configuration as JSON), a line each, checked as `shellLine`. */
export const pasteLines = (text: string): Line[] =>
  text.split("\n").map((l) => [shaped(showable(l), l)]);

/**
 * `value` cut to `max` code points before it is escaped (an escaped text cut could read back to
 * more than one text), with `marker` after it, outside the boundary, when it was cut.
 */
export function cut(value: string, max: number, marker: Static): Part[] {
  const c = cutCodePoints(value, max);
  return c.cut ? [untrusted(c.text), own(marker)] : [untrusted(c.text)];
}

/** saveslot's own wording with parts in it: t`table ${name(x)} has ${num(n)} rows`. */
export function t(strings: TemplateStringsArray, ...parts: readonly (Part | Line)[]): Part[] {
  const out: Part[] = [];
  strings.forEach((s, i) => {
    if (s !== "") out.push(own(s));
    const p = parts[i];
    if (p !== undefined) out.push(...(Array.isArray(p) ? p : [p as Part]));
  });
  return out;
}

/** `parts` with `sep` between them. */
export function join(parts: readonly Line[], sep: Line): Part[] {
  const out: Part[] = [];
  parts.forEach((p, i) => {
    if (i > 0) out.push(...sep);
    out.push(...p);
  });
  return out;
}

/** How the untrusted parts of an output are written: by where stdout goes and the option. */
export type Boundary =
  | { readonly kind: "terminal"; readonly color: boolean }
  | { readonly kind: "tagged" }
  | { readonly kind: "plain" };

/** Between two untrusted values that would touch in plain mode: they are never run together. */
const SEPARATOR = own(" ");

/**
 * The lines as one text. Tagged, one number for the whole output, drawn again until the output
 * holds it in its tags only. Plain, two untrusted values side by side get a space between them
 * (a value cannot end in what begins an escape, but they are kept apart all the same).
 */
export function render(
  given: readonly Line[],
  boundary: Boundary,
  draw: Draw = drawNumber,
): string {
  const tagged = boundary.kind === "tagged";
  // A row's cells as the mode writes them; a line for the tagged output only kept there.
  const lines = given
    .filter((line) => tagged || !line.some((p) => p.kind === "taggedOnly"))
    .map((line) =>
      line
        .flatMap((p) => (p.kind === "either" ? (tagged ? p.tagged : p.otherwise) : [p]))
        .flatMap((p) =>
          p.kind === "taggedOnly" ? [] : p.kind === "cells" && !tagged ? p.otherwise : [p],
        ),
    );
  const escaped = new Map<Part, string>();
  for (const line of lines) {
    for (const p of line) {
      if (p.kind === "untrusted") escaped.set(p, escapeUntrusted(p.text));
      // Written as JSON already: the escape set as `\uXXXX`.
      if (p.kind === "cells") escaped.set(p, p.text);
    }
  }
  const write = (mode: UntrustedMode) =>
    lines
      .map((line) => {
        const parts: Part[] = [];
        for (const p of line) {
          const last = parts[parts.length - 1];
          if (mode.kind === "plain" && last?.kind === "untrusted" && p.kind === "untrusted") {
            parts.push(SEPARATOR);
          }
          parts.push(p);
        }
        return parts
          .map((p) => (p.kind === "own" ? p.text : wrapEscaped(escaped.get(p) as string, mode)))
          .join("");
      })
      .join("\n");
  if (boundary.kind !== "tagged") return write(boundary);
  const tags =
    [...lines.flat()].filter((p) => p.kind === "untrusted" || p.kind === "cells").length * 2;
  // 64 random bits found in the output a hundred times running is no accident.
  for (let i = 0; i < 100; i++) {
    const n = draw();
    if (!/^[0-9a-f]{16}$/.test(n)) throw new Error("a boundary number is 16 lowercase hex digits");
    const text = write({ kind: "tagged", n });
    if (text.split(n).length - 1 === tags) return text;
  }
  throw new Error("no boundary number is free of the output");
}
