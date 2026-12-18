// The allowed values of a refusal that are saveslot's own codes (04-contract-types §9
// `allowed_values`), for the surfaces that write them: on their own, as no type file needs them.

import { FIELD_TYPES, SOURCE_KINDS, TIME_DEPENDENCIES } from "@fluxvita/saveslot-contract-core";
import { DECISIONS } from "./pending.ts";
import { LOOKUP_GROUP_BY } from "./read.ts";

/**
 * `allowed_values` that are saveslot's own codes (04-contract-types §9): field types, a rule's time
 * dependencies, the decisions an item takes, kinds of source, a lookup's grouping. A surface writes
 * one of these as it is; any other value (an enum field's values, which the user named) inside the
 * boundary. MCP and the CLI both read this.
 */
export const ALLOWED_VALUE_CODES: ReadonlySet<string> = new Set<string>([
  ...FIELD_TYPES,
  ...TIME_DEPENDENCIES,
  ...DECISIONS,
  ...SOURCE_KINDS,
  ...LOOKUP_GROUP_BY,
]);
