// A deletion's or a cancellation's receipt sent again against the first one (04-contract
// «A deletion's or a cancellation's receipt sent again»):
// each part is as the first receipt gave it, or is not given and `omitted` says so. What is given
// and differs, and what is missing with nothing said, are the defects looked for.

// biome-ignore lint/suspicious/noExplicitAny: receipts read as JSON
type Any = any;

/** What a receipt says of the moment it is sent, not of the operation. */
const OF_NOW = new Set([
  "replayed",
  "omitted",
  "states",
  "still_pending",
  "cancellable_until",
  "cancellable_until_by",
  "uncancellable",
]);
/** The lists the log does not keep, by the key of `omitted` that says so. */
const LEFT_OUT: Readonly<Record<string, RegExp>> = {
  rows: /^rows\[\]\.(?!ver$|ver_unknown$|target|result$)/,
  lists:
    /^(?:now_effective|now_removes_others(?:_total)?|now_shorter(?:_total)?|now_overridden|group_keys_cleared|history_erased(?:_total|_tables)?|cancelled\.(?:reverted|same_key|rows\[\]\.came_back))$/,
  derived_values: /^(?:derived|derived_total|totals\.derived|cancelled\.derived)$/,
  deleted_content: /^(?:now_effective_total|now_awaiting\[\]\.impact)$/,
};

const isObject = (x: unknown): x is Record<string, Any> =>
  x !== null && typeof x === "object" && !Array.isArray(x);

function differences(a: Any, b: Any, path: string, out: [string, Any, Any][]): void {
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length)
    a.forEach((x, i) => {
      differences(x, b[i], `${path}[]`, out);
    });
  else if (isObject(a) && isObject(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
      if (!OF_NOW.has(k)) differences(a[k], b[k], path === "" ? k : `${path}.${k}`, out);
  } else out.push([path, a, b]);
}

/** What of `again` is neither as `first` gave it nor said to be left out, as text. */
export function notToldAlike(first: Any, again: Any): string[] {
  const omitted = new Set<string>(again.omitted ?? []);
  const out: string[] = [];
  const say = (what: string, a: unknown, b: unknown) =>
    out.push(`${what}: ${JSON.stringify(a)} then ${JSON.stringify(b)}`);
  const found: [string, Any, Any][] = [];
  differences(JSON.parse(JSON.stringify(first)), JSON.parse(JSON.stringify(again)), "", found);
  for (const [path, a, b] of found) {
    // A version, and whether the row was there: as it was, or said not to be known.
    if (/^(?:cancelled\.)?rows\[\]\.ver(?:_unknown)?$/.test(path)) continue;
    const gone = b === undefined || (Array.isArray(b) && b.length === 0);
    const counted = path === "derived_total" || path === "totals.derived";
    if (
      (gone || counted) &&
      Object.entries(LEFT_OUT).some(([said, paths]) => omitted.has(said) && paths.test(path))
    )
      continue;
    say(path, a, b);
  }
  /** The version a row has by the operation itself: a cancellation's rows come without `result`. */
  const own = `v${/(\d+\.\d+)$/.exec(first.item_ver ?? first.deletion?.item_ver ?? "")?.[1]}`;
  const rowsOf = (r: Any): Any[] => r.cancelled?.rows ?? r.rows ?? [];
  rowsOf(first).forEach((a, i) => {
    const b = rowsOf(again)[i] ?? {};
    if (b.ver_unknown !== true) {
      if (a.ver !== b.ver) say("rows[].ver", a, b);
      return;
    }
    if (b.ver !== undefined || !omitted.has("deleted_content")) say("rows[].ver_unknown", a, b);
    // A version the operation gave the row stays known.
    if (b.result !== undefined ? b.result !== "sources_changed" : a.ver === own)
      say("a version the operation gave, said not to be known", a, b);
  });
  return out;
}

/** How many of the rows a receipt lists, and how many with a version not known. */
export const unknownRows = (r: Any): readonly [number, number] => {
  const rows: Any[] = r.cancelled?.rows ?? r.rows ?? [];
  return [rows.length, rows.filter((x) => x.ver_unknown === true).length];
};
