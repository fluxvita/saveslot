// The internal HTTP interface between saveslot and a provider of linked tables
// (docs/zh-CN/spec/02-architecture.md «The provider of linked tables», «The HTTP interface in detail»), interface version 1: one
// JSON Schema (draft 2020-12) for each call's request and each call's answer. A provider is checked
// against them by the conformance kit (conformance.ts); saveslot's own client reads answers by the
// same shapes.
//
// What a schema cannot say is the kit's: a row's values by the types of the fields it resolved to,
// at most the rows asked for, an enum's value among its values.

import { FIELD_TYPES } from "@fluxvita/saveslot-contract-core";

/** The interface version this release speaks. */
export const LINKED_PROVIDER_INTERFACE_VERSION = 1;

/** The calls of interface version 1, each after the provider's address and `/`. */
export const LINKED_PROVIDER_CALLS = [
  "resolve",
  "read",
  "catalog",
  "channels",
  "channel_tables",
] as const;
export type LinkedProviderCall = (typeof LINKED_PROVIDER_CALLS)[number];

/** The longest text of the provider's saveslot keeps (a reason, a description, a name), in code points. */
export const LINKED_PROVIDER_TEXT_MAX = 512;

type Schema = Readonly<Record<string, unknown>>;

const DIALECT = "https://json-schema.org/draft/2020-12/schema";
const str: Schema = { type: "string" };
const nonEmpty: Schema = { type: "string", minLength: 1 };

/** The field types a linked table's field may have: the contract's, a reference excepted. */
export const LINKED_FIELD_TYPES: readonly string[] = FIELD_TYPES.filter((t) => t !== "ref");

const caller: Schema = {
  type: "object",
  properties: {
    principal: nonEmpty,
    kind: { enum: ["user", "connection"] },
    all_slots: { type: "boolean" },
  },
  required: ["principal", "kind", "all_slots"],
  additionalProperties: false,
};

const field: Schema = {
  type: "object",
  properties: {
    name: nonEmpty,
    type: { enum: LINKED_FIELD_TYPES },
    description: str,
    // The field's names for people: a base field's rules (at most 8 and the rest), checked by
    // `resolutionProblem` and the kernel.
    aliases: { type: "array", items: str },
    values: { type: "array", items: str, minItems: 1 },
    unit: nonEmpty,
    scale: { type: "integer", minimum: 0 },
  },
  required: ["name", "type", "description"],
  additionalProperties: false,
};

const time: Schema = {
  oneOf: [
    {
      type: "object",
      properties: { type: { const: "event" }, field: nonEmpty },
      required: ["type", "field"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: { type: { const: "none" } },
      required: ["type"],
      additionalProperties: false,
    },
  ],
};

const resolutionProperties = {
  fields: { type: "array", items: field, minItems: 1 },
  time,
  structure_version: nonEmpty,
  default_window_hours: { type: "integer", minimum: 1 },
};
const resolution: Schema = {
  type: "object",
  properties: resolutionProperties,
  required: ["fields", "time", "structure_version"],
  additionalProperties: false,
};

/** A value as the contract writes it (04-contract-types §1.4): the kit checks it by its field's type. */
const value: Schema = {
  oneOf: [
    { type: "string" },
    { type: "boolean" },
    { type: "null" },
    {
      type: "object",
      properties: { value: str, unit: nonEmpty },
      required: ["value", "unit"],
      additionalProperties: false,
    },
  ],
};

const outcome = (name: string, props: Record<string, Schema> = {}, required: string[] = []) => ({
  type: "object",
  properties: { outcome: { const: name }, ...props },
  required: ["outcome", ...required],
  additionalProperties: false,
});

const moment: Schema = { type: "string", format: "date-time" };

const channel: Schema = {
  type: "object",
  properties: {
    channel: nonEmpty,
    name: str,
    connected: { type: "boolean" },
    last_sync: moment,
    failing: { type: "boolean" },
    connect_at: str,
    tables: { type: "array", items: nonEmpty },
  },
  required: ["channel", "name", "connected", "tables"],
  additionalProperties: false,
};

const channelTable: Schema = {
  type: "object",
  properties: { ...resolutionProperties, table: nonEmpty, target: nonEmpty },
  required: ["table", "target", "fields", "time", "structure_version"],
  additionalProperties: false,
};

const schema = (id: string, body: Schema): Schema => ({
  $schema: DIALECT,
  $id: `https://saveslot.ai/schemas/linked-provider/v1/${id}.json`,
  ...body,
});

/** Each call's request (none for `capabilities`, a GET) and answer, for interface version 1. */
export const LINKED_PROVIDER_SCHEMAS = {
  capabilities: {
    answer: schema("capabilities.answer", {
      type: "object",
      properties: {
        interface_versions: { type: "array", items: { type: "integer" } },
        calls: { type: "array", items: str },
      },
      required: ["interface_versions", "calls"],
    }),
  },
  resolve: {
    request: schema("resolve.request", {
      type: "object",
      properties: { tenant: nonEmpty, target: nonEmpty, caller, slot: nonEmpty },
      required: ["tenant", "target", "caller"],
      additionalProperties: false,
    }),
    answer: schema("resolve.answer", {
      oneOf: [
        outcome("resolved", { resolution }, ["resolution"]),
        outcome("not_found"),
        outcome("refused", { reason: str }, ["reason"]),
      ],
    }),
  },
  read: {
    request: schema("read.request", {
      type: "object",
      properties: {
        tenant: nonEmpty,
        target: nonEmpty,
        structure_version: nonEmpty,
        caller,
        range: {
          type: "object",
          properties: { from: moment, to: moment },
          additionalProperties: false,
        },
        fields: { type: "array", items: nonEmpty, minItems: 1 },
        limits: {
          type: "object",
          properties: {
            rows: { type: "integer", minimum: 1 },
            bytes: { type: "integer", minimum: 1 },
          },
          required: ["rows", "bytes"],
          additionalProperties: false,
        },
      },
      required: ["tenant", "target", "structure_version", "caller", "fields", "limits"],
      additionalProperties: false,
    }),
    answer: schema("read.answer", {
      oneOf: [
        outcome(
          "rows",
          {
            rows: { type: "array", items: { type: "object", additionalProperties: value } },
            filtered: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  from: moment,
                  to: moment,
                  fields: { type: "array", items: nonEmpty, minItems: 1 },
                  reason: str,
                },
                required: ["reason"],
                additionalProperties: false,
              },
            },
            truncated: { enum: ["rows", "bytes"] },
          },
          ["rows"],
        ),
        outcome("structure_unavailable", { current_version: nonEmpty }, ["current_version"]),
        outcome("target_not_found"),
      ],
    }),
  },
  channels: {
    request: schema("channels.request", {
      type: "object",
      properties: { tenant: nonEmpty, caller },
      required: ["tenant", "caller"],
      additionalProperties: false,
    }),
    answer: schema("channels.answer", {
      oneOf: [outcome("channels", { channels: { type: "array", items: channel } }, ["channels"])],
    }),
  },
  catalog: {
    request: schema("catalog.request", {
      type: "object",
      properties: {
        tenant: nonEmpty,
        caller,
        targets: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: { target: nonEmpty, structure_version: nonEmpty },
            required: ["target", "structure_version"],
            additionalProperties: false,
          },
        },
      },
      required: ["tenant", "caller", "targets"],
      additionalProperties: false,
    }),
    answer: schema("catalog.answer", {
      oneOf: [
        outcome(
          "catalog",
          {
            entries: {
              type: "array",
              items: {
                oneOf: [
                  {
                    type: "object",
                    properties: {
                      target: nonEmpty,
                      rows: { type: "integer", minimum: 0 },
                      earliest: moment,
                      latest: moment,
                    },
                    required: ["target"],
                    additionalProperties: false,
                  },
                  {
                    type: "object",
                    properties: { target: nonEmpty, unavailable: { const: true } },
                    required: ["target", "unavailable"],
                    additionalProperties: false,
                  },
                ],
              },
            },
          },
          ["entries"],
        ),
      ],
    }),
  },
  channel_tables: {
    request: schema("channel_tables.request", {
      type: "object",
      properties: { tenant: nonEmpty, channel: nonEmpty, caller },
      required: ["tenant", "channel", "caller"],
      additionalProperties: false,
    }),
    answer: schema("channel_tables.answer", {
      oneOf: [
        outcome("tables", { tables: { type: "array", items: channelTable } }, ["tables"]),
        outcome("not_found"),
      ],
    }),
  },
} as const;
