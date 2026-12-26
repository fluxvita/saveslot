// Shapes shared by the gateway, the subscriptions and the sync.

import type { CoreDatabase } from "./database.ts";
import { NumberText } from "./number-text.ts";
import { digest, type Sealer } from "./seal.ts";

/**
 * What a table or a field is called in people's languages, by BCP 47 language tag (`en`, `zh-CN`),
 * as a connector declared it: `displayName` picks the one to show.
 */
export type Labels = Readonly<Record<string, string>>;

/** A field of a table, as a schema draft gives it (04-contract-types §5.3), with its labels. */
export interface FieldDocument {
  readonly name: string;
  readonly type: string;
  readonly description?: string;
  readonly labels?: Labels;
  readonly required?: boolean;
  readonly [more: string]: unknown;
}

/** A table a connector declared, as its schema draft gave it, with its labels. */
export interface TableDocument {
  readonly name: string;
  readonly kind: string;
  readonly description?: string;
  readonly labels?: Labels;
  readonly time: {
    readonly type: string;
    readonly field?: string;
    readonly [more: string]: unknown;
  };
  readonly fields: readonly FieldDocument[];
  readonly external_key: readonly string[];
  readonly [more: string]: unknown;
}

/** What connector-core needs everywhere. */
export interface Context {
  readonly db: CoreDatabase;
  /** The schema its tables are in, checked: safe to put in a statement. */
  readonly s: string;
  readonly sealer: Sealer;
  readonly now: () => Date;
}

/** A contract error body (05-surfaces §14). */
export class CoreError extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Readonly<Record<string, unknown>>;
  constructor(
    status: number,
    code: string,
    message: string,
    extra: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }

  toResponse(): Response {
    return Response.json(
      { error: { code: this.code, message: this.message, ...this.extra } },
      { status: this.status },
    );
  }
}

/**
 * The value `o` has under its own key `k`, undefined when it has none. A field may be named after
 * a member every object inherits (`constructor`, `toString`): read as `o[k]`, such a field would
 * always have a value, the inherited function.
 */
export const ownValue = <T>(o: Readonly<Record<string, T>>, k: string): T | undefined =>
  Object.hasOwn(o, k) ? o[k] : undefined;

/** A record's source key, as one text: the key fields' values in the key's order, text in NFC. */
export function recordKey(
  key: readonly string[],
  values: Readonly<Record<string, unknown>>,
): string {
  return JSON.stringify(
    key.map((f) => {
      const v = ownValue(values, f);
      return typeof v === "string" ? v.normalize("NFC") : v;
    }),
  );
}

/** JSON with object keys in order: the same record gives the same text. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  );
}

/** A JSON object: not null, not an array, not a number kept as its text. */
export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof NumberText);
}

/** The context a record's data was sealed with, before layout version 4 kept it in the clear. */
export function recordContext(
  sourceAccount: string,
  slot: string,
  table: string,
  key: string,
): string {
  return `record:${sourceAccount}:${slot}:${table}:${key}`;
}

/** A BCP 47 language tag, as far as the form goes: `en`, `zh-CN`, `zh-Hant-TW`. */
export const LANGUAGE_TAG = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/;

/** The most characters a label has. */
export const MAX_LABEL = 200;

/**
 * The script a region writes a language in, where a tag often leaves it out (`zh-TW` is `zh-Hant-TW`),
 * and the region a script stands for when a tag gives it alone (`zh-Hans` as `zh-CN`): by language,
 * lower case.
 */
const SCRIPT_OF_REGION: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  zh: { cn: "hans", sg: "hans", my: "hans", tw: "hant", hk: "hant", mo: "hant" },
};
const REGION_OF_SCRIPT: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  zh: { hans: "cn", hant: "tw" },
};

/** A language tag's language, script and region, lower case; the script and region when given. */
function subtags(tag: string): { lang: string; script?: string; region?: string } {
  const [lang = "", ...rest] = tag.toLowerCase().split("-");
  const script = rest.find((p, i) => i === 0 && /^[a-z]{4}$/.test(p));
  const region = rest.find((p, i) => i === (script ? 1 : 0) && /^([a-z]{2}|\d{3})$/.test(p));
  return {
    lang,
    ...(script === undefined ? {} : { script }),
    ...(region === undefined ? {} : { region }),
  };
}

/** The script of a tag: given, or the one its region writes the language in. */
function scriptOf(t: { lang: string; script?: string; region?: string }): string | undefined {
  return t.script ?? (t.region === undefined ? undefined : SCRIPT_OF_REGION[t.lang]?.[t.region]);
}

/**
 * The name to show for a table or a field in `language` (a BCP 47 tag), whatever the case of the
 * tags:
 * 1. the label of the tag, then of a shorter form of it (`zh-Hant-TW`, `zh-Hant`, `zh`);
 * 2. the tag without its script (`zh-Hans-CN` as `zh-CN`), the script a region implies (`zh-HK`
 *    as `zh-Hant`), the region a script alone stands for (`zh-Hans` as `zh-CN`, `zh-Hant` as
 *    `zh-TW`), then any label of the same language in the same script (`zh-HK` for `zh-MO`);
 * 3. the `en` label, the description, the name.
 */
export function displayName(
  item: {
    readonly name: string;
    readonly description?: string | undefined;
    readonly labels?: Labels | undefined;
  },
  language: string,
): string {
  const labels = new Map(
    Object.entries(item.labels ?? {}).map(([tag, label]) => [tag.toLowerCase(), label] as const),
  );
  const parts = language.toLowerCase().split("-");
  const tried: string[] = [];
  for (let n = parts.length; n > 0; n--) tried.push(parts.slice(0, n).join("-"));
  const t = subtags(language);
  const script = scriptOf(t);
  if (t.script !== undefined && t.region !== undefined) tried.push(`${t.lang}-${t.region}`);
  if (t.script === undefined && script !== undefined) tried.push(`${t.lang}-${script}`);
  const region = script === undefined ? undefined : REGION_OF_SCRIPT[t.lang]?.[script];
  if (region !== undefined) tried.push(`${t.lang}-${region}`);
  for (const tag of tried) {
    const label = labels.get(tag);
    if (label) return label;
  }
  if (script !== undefined) {
    for (const [tag, label] of labels) {
      const other = subtags(tag);
      if (label && other.lang === t.lang && scriptOf(other) === script) return label;
    }
  }
  return labels.get("en") || item.description || item.name;
}

/**
 * Whether the database can keep a value as JSON (`jsonb`): no text in it, its keys included, holds
 * a NUL or a lone surrogate.
 */
export function storable(value: unknown): boolean {
  if (typeof value === "string") return value.isWellFormed() && !value.includes("\u0000");
  if (Array.isArray(value)) return value.every(storable);
  if (isObject(value)) return Object.entries(value).every(([k, v]) => storable(k) && storable(v));
  return true;
}

/**
 * What a layout's tables are, as one digest: the same tables give the same text, whatever order
 * they are listed in.
 */
export function layoutDigest(tables: readonly TableDocument[]): string {
  return digest(
    canonical([...tables].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))),
  );
}
