// How wide a table's columns are and in which order they stand: a choice of this device, made with the
// mouse on the heading, that leaves the data as it is.

const KEY = "saveslot.web.table-layout.v1";

export interface TableLayout {
  /** The names of the fields a person put in order; one that is not in it stands where it would. */
  readonly order: readonly string[];
  /** The columns' widths in pixels; empty: as wide as what is in them. */
  readonly widths: Readonly<Record<string, number>>;
}

export const NO_LAYOUT: TableLayout = { order: [], widths: {} };

export const MIN_COLUMN = 64;
export const MAX_COLUMN = 960;

export const isLaidOut = (l: TableLayout): boolean =>
  l.order.length > 0 || Object.keys(l.widths).length > 0;

export const columnSize = (px: number): number =>
  Math.round(Math.min(MAX_COLUMN, Math.max(MIN_COLUMN, px)));

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function readAll(): Record<string, unknown> {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return isObject(all) ? all : {};
  } catch {
    return {};
  }
}

/** The layout of a table on this device; `key` is made of IDs only. */
export function savedLayout(key: string): TableLayout {
  const all = readAll();
  const one = Object.hasOwn(all, key) ? all[key] : undefined;
  if (!isObject(one)) return NO_LAYOUT;
  const { order, widths } = one;
  return {
    order: Array.isArray(order) ? order.filter((n): n is string => typeof n === "string") : [],
    widths: isObject(widths)
      ? Object.fromEntries(
          Object.entries(widths).flatMap(([n, w]) =>
            typeof w === "number" && Number.isFinite(w) ? [[n, columnSize(w)]] : [],
          ),
        )
      : {},
  };
}

export function saveLayout(key: string, layout: TableLayout): void {
  const all = readAll();
  delete all[key];
  if (isLaidOut(layout)) all[key] = layout;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // No storage here: the choice lasts as long as the page.
  }
}

/** The fields as the person put them; one that came later stands after the one it follows. */
export function inOrder<F extends { readonly name: string }>(
  fields: readonly F[],
  order: readonly string[],
): readonly F[] {
  if (order.length === 0) return fields;
  const by = new Map(fields.map((f) => [f.name, f]));
  const out = [...new Set(order)].flatMap((n) => by.get(n) ?? []);
  fields.forEach((f, i) => {
    if (out.includes(f)) return;
    const before = fields[i - 1];
    out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, f);
  });
  return out;
}

/** The names with `name` put before `before`, or at the end. */
export function moved(
  names: readonly string[],
  name: string,
  before: string | undefined,
): readonly string[] {
  if (name === before) return names;
  const rest = names.filter((n) => n !== name);
  const at = before === undefined ? -1 : rest.indexOf(before);
  rest.splice(at < 0 ? rest.length : at, 0, name);
  return rest;
}
