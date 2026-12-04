// What a connector developer implements: the slot and the tables the connector writes to,
// declared on a `SchemaBuilder` the SDK hands over. The SDK creates the slot at `init` when it
// does not exist yet.

import { SaveslotError } from "../errors.ts";
import type { Labels, TableDefinition } from "./definition.ts";

/** Implemented by the connector developer and set on the SDK's builder. */
export interface ConnectorProvider {
  /** Add the slot and its tables to `schema`, and return it. Called once, by `init`. */
  defineSchema(schema: SchemaBuilder): SchemaBuilder;
}

/** What `defineSchema` declared. */
export interface DeclaredSchema {
  readonly slot: string;
  readonly timezone: string;
  readonly tables: readonly TableDefinition[];
}

/** Collects the slot and the tables a connector writes to. */
export class SchemaBuilder {
  #slot: { name: string; timezone: string } | undefined;
  readonly #tables: TableDefinition[] = [];

  /** The slot written to, and its IANA time zone (`UTC`, `Asia/Shanghai`). Exactly once. */
  addSlot(slot: string, timezone: string): this {
    if (this.#slot !== undefined) {
      throw invalidSchema("a connector writes to one slot: addSlot was called twice");
    }
    if (slot.trim() === "" || timezone.trim() === "") {
      throw invalidSchema("addSlot needs a slot name and a time zone");
    }
    this.#slot = { name: slot, timezone };
    return this;
  }

  /** A table in the slot. Table names are unique regardless of ASCII case. */
  addTable(table: TableDefinition): this {
    const name = table.name.toLowerCase();
    if (this.#tables.some((t) => t.name.toLowerCase() === name)) {
      throw invalidSchema(`the table ${table.name} was added twice`);
    }
    checkLabels(table.labels, `the table ${table.name}`);
    for (const f of table.fields) checkLabels(f.labels, `the field ${table.name}.${f.name}`);
    this.#tables.push(table);
    return this;
  }

  /** @internal What was declared; the SDK calls it after `defineSchema`. */
  declared(): DeclaredSchema {
    if (this.#slot === undefined) throw invalidSchema("defineSchema did not call addSlot");
    if (this.#tables.length === 0) throw invalidSchema("defineSchema did not add any table");
    return { slot: this.#slot.name, timezone: this.#slot.timezone, tables: [...this.#tables] };
  }
}

function invalidSchema(message: string): SaveslotError {
  return new SaveslotError("invalid_schema", message);
}

/** A BCP 47 language tag, as far as the form goes: `en`, `zh-CN`, `zh-Hant-TW`. */
export const LANGUAGE_TAG = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/;

/** The most characters a label has. */
export const MAX_LABEL = 200;

function checkLabels(labels: Labels | undefined, of: string): void {
  if (labels === undefined) return;
  if (typeof labels !== "object" || labels === null || Array.isArray(labels)) {
    throw invalidSchema(`the labels of ${of} must be an object of names by language tag`);
  }
  for (const [tag, label] of Object.entries(labels)) {
    if (!LANGUAGE_TAG.test(tag)) {
      throw invalidSchema(`the labels of ${of}: ${tag} is not a language tag (en, zh-CN)`);
    }
    if (typeof label !== "string" || label.trim() === "" || label.length > MAX_LABEL) {
      throw invalidSchema(
        `the labels of ${of}: the ${tag} label must be 1–${MAX_LABEL} characters`,
      );
    }
  }
}
