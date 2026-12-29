// The contract's UntrustedText (docs/zh-CN/spec/04-contract-types.md §1.4): every field typed so,
// by the interface it is in, and where MCP shows it. A test reads the spec and fails when a field
// typed UntrustedText is missing here, so the list cannot fall behind the contract by hand.
//
// Field values are untrusted by their type, not by a field of their own: a `text` value is
// UntrustedText (04-contract-types §1.4 `Value`). A result does not carry its fields' types, so
// every string value is shown as untrusted, whatever its shape, and a quantity's unit with it;
// numbers and booleans are not text (`fieldValue` in render.ts). A test puts a payload in every
// string of a result and finds it inside the boundary only (render.test.ts).

import type { ToolName } from "./names.ts";

/** record_lookup is held back in this version (05 §1): what it gives is shown nowhere. */
const LOOKUP_HELD_BACK = "record_lookup is not offered in this version (05 §1)";

/** Administrative operations are the user's own, with a user session. */
const ADMINISTRATIVE = "an administrative operation: no MCP tool (05 §1)";

/** Sharing an Artifact is a person's decision, and what is shared is seen by a person. */
const SHARING_NOT_ON_MCP = "sharing an Artifact has no MCP tool (12-artifacts/06-sharing)";

/** Where a field is shown: on a tool, or nowhere in this version, and why. */
export type Shown = { readonly tool: ToolName } | { readonly not: string };

export const UNTRUSTED_FIELDS = {
  "Value.text": { tool: "record_read" },
  "CatalogList.description": { tool: "slot_list" },
  "CatalogList.aliases": { tool: "slot_list" },
  // A display name is for people (07 «Display names»): slot_list, the Agent's list to pick a slot
  // from, leaves it out.
  "CatalogList.label": { not: "slot_list does not show display names: they are for people" },
  // A slot's hints at the list level: values taken from its rows (04-contract §10 `catalog`).
  "CatalogList.common": { tool: "slot_list" },
  // Who the caller is (04-contract §10 `catalog`): a connection's name. slot_list does not show it.
  "CatalogList.name": {
    not: "the caller's own name at the list level: slot_list does not show it",
  },
  "CatalogTables.description": { tool: "slot_describe" },
  "CatalogTables.aliases": { tool: "slot_describe" },
  // A table's and its fields' display names (07 «Display names»).
  "CatalogTables.label": { tool: "slot_describe" },
  // A field's examples are not given in this version (04-contract-types §0.2); a derived table's
  // rule is shown by its ID, version and depends_on, not its SQL.
  "CatalogTables.examples": {
    not: "a field's examples are not given in this version (04-contract-types §0.2)",
  },
  "CatalogTables.sql": { not: "slot_describe shows a derived table's rule by its ID, not its SQL" },
  // A column's display name (03-data-model/11 «Output columns and their fields»): for people, so
  // record_sql's text, which an Agent reads and writes the next query from, leaves it out.
  "SqlResult.label": { not: "record_sql does not show display names: they are for people" },
  // The same in an Artifact query's outcome: artifact_get shows a column's name and unit only.
  "QueryOutcome.label": {
    not: "artifact_get shows a column's name and unit, not its display name",
  },
  // The member that issued a connection, in `connections.list`: for a person who manages them.
  "Connection.label": { not: "no tool lists connections" },
  "SourceRef.text": { tool: "history_show" },
  "SourcesListResult.excerpt": { tool: "source_find" },
  "SourcesListResult.name": { tool: "source_find" },
  "SourcesGetResult.text": { tool: "source_get" },
  "SourcesGetResult.name": { tool: "source_get" },
  "SourcesGetResult.origin": { tool: "source_get" },
  "SourcesGetResult.excerpt": { tool: "source_get" },
  "ItemResolution.note": { tool: "pending_show" },
  EntityKeyText: { tool: "record_write" },
  "ValidationDetail.sql_message": { tool: "artifact_create" },
  "ValidationDetail.provider_reason": { tool: "slot_create" },
  "ChannelsListResult.name": { tool: "channel_list" },
  "ChannelsListResult.connect_at": { tool: "channel_list" },
  "ChannelsTablesResult.description": { tool: "channel_tables" },
  "ChannelsTablesResult.aliases": { tool: "channel_tables" },
  "LinkedRead.reason": { tool: "record_read" },
  // The titles of the Artifacts a deletion or a schema change touches (05 §6), and the Artifacts'.
  "DeletionPreviewResult.title": { tool: "deletion_preview" },
  "SlotDeletionPreviewResult.title": { tool: "deletion_preview" },
  "SchemaDraftResult.title": { tool: "slot_change" },
  "SlotsRemoveResult.title": {
    not: "slot removal is the user's own (06-cli `slot remove`), not an MCP tool (05 §1)",
  },
  "ArtifactSummary.title": { tool: "artifact_list" },
  "ArtifactGetResult.note": { tool: "artifact_get" },
  "ArtifactShare.account": { not: SHARING_NOT_ON_MCP },
  "SharedEntry.title": { not: SHARING_NOT_ON_MCP },
  "SharedEntry.from": { not: SHARING_NOT_ON_MCP },
  "SharedEvaluation.from": { not: SHARING_NOT_ON_MCP },
  "SharedOutcome.label": { not: SHARING_NOT_ON_MCP },
  "LookupMatched.term": { not: LOOKUP_HELD_BACK },
  "LookupMatched.value": { not: LOOKUP_HELD_BACK },
  "LookupAnswered.values": { not: LOOKUP_HELD_BACK },
  "LookupCandidate.description": { not: LOOKUP_HELD_BACK },
  "LookupNoMatch.description": { not: LOOKUP_HELD_BACK },
  // A connection's name in the operation feed (04-contract §10 `activity`): no MCP tool.
  "ActivityEntry.name": { not: "activity has no MCP tool in this version (05 §1)" },
  "ResolveParams.note": {
    not: "a parameter: what the caller sends, shown back as ItemResolution.note",
  },
  // The names of a tenant and its user, and the account name of who accepted an invitation.
  "TenantsListResult.name": { not: ADMINISTRATIVE },
  "TenantsListResult.user_name": { not: ADMINISTRATIVE },
  "TenantsRenameResult.name": { not: ADMINISTRATIVE },
  "TenantsRenameResult.user_name": { not: ADMINISTRATIVE },
  "InvitationBase.account": { not: ADMINISTRATIVE },
} as const satisfies Record<string, Shown>;

export type UntrustedField = keyof typeof UNTRUSTED_FIELDS;
