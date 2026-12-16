// A field's aliases under a schema field's rules (07-schema-evolution «Aliases»; decision
// linked-field-aliases §3.1), as a linked table's field takes them from its connector's draft.

/** Without ASCII case, as names are compared. */
export const foldAscii = (x: string): string => x.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** The boundary markers of untrusted text, never in an alias. */
const MARKERS = ["<untrusted-data-", "</untrusted-data-"];

/**
 * One alias on its own: well-formed NFC text, not empty, at most 64 code points, no control
 * character or line or paragraph separator, no white space around it, no boundary marker.
 */
export function aliasWellFormed(a: unknown): a is string {
  return (
    typeof a === "string" &&
    a !== "" &&
    a.isWellFormed() &&
    a.normalize("NFC") === a &&
    [...a].length <= 64 &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(a) &&
    !/^\s|\s$/u.test(a) &&
    !MARKERS.some((m) => a.includes(m))
  );
}

/**
 * Whether a field's aliases keep the rules: at most 8, each well-formed, none twice in the field
 * nor any of `names` (the table's field names, folded), without ASCII case. None is fine.
 */
export function aliasesKeepRules(aliases: unknown, names: ReadonlySet<string>): boolean {
  if (aliases === undefined) return true;
  if (!Array.isArray(aliases) || aliases.length > 8) return false;
  const seen = new Set<string>();
  for (const a of aliases) {
    if (!aliasWellFormed(a) || seen.has(foldAscii(a)) || names.has(foldAscii(a))) return false;
    seen.add(foldAscii(a));
  }
  return true;
}

/**
 * The aliases of a stored field that keep the rules, in order: a layout declared before they were
 * checked may hold some that do not, and one of those must not break resolving its table. The
 * first 8 good ones, each once, none a field's name.
 */
export function usableAliases(aliases: unknown, names: ReadonlySet<string>): string[] {
  if (!Array.isArray(aliases)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of aliases) {
    if (out.length === 8) break;
    if (!aliasWellFormed(a) || seen.has(foldAscii(a)) || names.has(foldAscii(a))) continue;
    seen.add(foldAscii(a));
    out.push(a);
  }
  return out;
}
