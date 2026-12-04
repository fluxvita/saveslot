// Shapes shared by the gateway, the subscriptions and the sync.

import type { CoreDatabase } from "./database.ts";
import type { Sealer } from "./seal.ts";

/** A field of a table, as a schema draft gives it (04-contract-types §5.3). */
export interface FieldDocument {
  readonly name: string;
  readonly type: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly [more: string]: unknown;
}

/** A table a connector declared, as its schema draft gave it. */
export interface TableDocument {
  readonly name: string;
  readonly kind: string;
  readonly description?: string;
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
