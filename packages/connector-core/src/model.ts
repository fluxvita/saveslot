// Shapes shared by the gateway, the subscriptions and the sync.

import type { CoreDatabase } from "./database.ts";
import type { Sealer } from "./seal.ts";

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

/** A record's source key, as one text: the key fields' values in the key's order, text in NFC. */
export function recordKey(
  key: readonly string[],
  values: Readonly<Record<string, unknown>>,
): string {
  return JSON.stringify(
    key.map((f) => {
      const v = values[f];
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

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The context a record's data is sealed with. */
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
 * The name to show for a table or a field in `language` (a BCP 47 tag): that language's label,
 * then that of a shorter form of the tag (`zh-Hant-TW`, `zh-Hant`, `zh`), then the `en` one, then
 * the description, then the name. Tags are matched whatever their case.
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
  for (let n = parts.length; n > 0; n--) {
    const label = labels.get(parts.slice(0, n).join("-"));
    if (label) return label;
  }
  return labels.get("en") || item.description || item.name;
}
