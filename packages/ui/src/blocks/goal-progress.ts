// The progress of one row of `goals` (12-artifacts/02-blocks «Core blocks»): the bar and what the text
// beside the name says, by the kind of goal the row is.

/** A cell of a result, as the blocks have it. */
type CellValue = string | number | boolean | null;

export type GoalKind = "up_good" | "down_good" | "neutral" | "down_to";

export interface GoalProgress {
  /** How full the bar is, 0 to 100; without it neither the bar nor its track is drawn. */
  readonly bar?: number;
  /** A share in percent, the amount over or left as a decimal text, or that the goal is reached. */
  readonly text:
    | { readonly kind: "share"; readonly percent: number }
    | { readonly kind: "over" | "left"; readonly amount: string }
    | { readonly kind: "reached" };
  readonly tone: "good" | "bad" | "flat";
}

/** The kind a value of `polarity_column` names; `undefined` is a block without the column. */
export function goalKind(value: CellValue | undefined): GoalKind {
  if (value === undefined) return "up_good";
  return value === "up_good" || value === "down_good" || value === "down_to" ? value : "neutral";
}

const isNumber = (v: CellValue | undefined): v is string | number =>
  (typeof v === "number" || (typeof v === "string" && v.trim() !== "")) &&
  Number.isFinite(Number(v));

/** `a - b` in decimals: no `0.7000000000000028`. */
export function minus(a: string | number, b: string | number): string {
  const parts = [a, b].map((v) => /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(v).trim()));
  const [x, y] = parts;
  // A number written with an exponent, which no result column gives.
  if (x == null || y == null) return String(Number(a) - Number(b));
  const scale = Math.max(x[3]?.length ?? 0, y[3]?.length ?? 0);
  const whole = (m: RegExpExecArray) =>
    BigInt(`${m[1] ?? ""}${m[2] ?? ""}${(m[3] ?? "").padEnd(scale, "0")}`);
  const d = whole(x) - whole(y);
  const digits = (d < 0n ? -d : d).toString().padStart(scale + 1, "0");
  const cut = digits.length - scale;
  const fraction = digits.slice(cut).replace(/0+$/, "");
  return `${d < 0n ? "-" : ""}${digits.slice(0, cut)}${fraction === "" ? "" : `.${fraction}`}`;
}

/** `undefined`: the row has no progress. */
export function goalProgress(
  current: CellValue | undefined,
  target: CellValue | undefined,
  start: CellValue | undefined,
  kind: GoalKind,
): GoalProgress | undefined {
  if (!isNumber(current) || !isNumber(target)) return undefined;
  const beyond = minus(current, target);
  const over = Number(beyond) > 0;

  if (kind === "down_to") {
    const started = isNumber(start) && Number(minus(start, target)) > 0;
    if (!over) return { ...(started ? { bar: 100 } : {}), text: { kind: "reached" }, tone: "good" };
    const done = started
      ? (Number(minus(start, current)) / Number(minus(start, target))) * 100
      : undefined;
    return {
      // Rounded down: a full bar is a goal that is reached.
      ...(done !== undefined ? { bar: Math.max(0, Math.floor(done)) } : {}),
      text: { kind: "left", amount: beyond },
      tone: "flat",
    };
  }

  if (kind === "down_good" && over)
    return { bar: 100, text: { kind: "over", amount: beyond }, tone: "bad" };
  if (Number(target) <= 0) return undefined;
  const percent = Math.round((Number(current) / Number(target)) * 100);
  const met = kind === "down_good" || (kind === "up_good" && Number(beyond) >= 0);
  return {
    bar: Math.min(100, Math.max(0, percent)),
    text: { kind: "share", percent },
    tone: met ? "good" : "flat",
  };
}
