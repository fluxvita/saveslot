// The tool names of this version (05-surfaces «Tools and the operations they map to»): a group,
// one of saveslot's own nouns, then the action, joined with `_`; no `saveslot_` prefix, which the
// host already shows with the service's name.

import type { ToolName } from "@fluxvita/saveslot-contract";

export type { ToolName };

/**
 * Which renderer a tool's result is rendered by, and which budget it is held to: the contract
 * operation's own (several tools share one), as the result does not say which tool asked.
 */
export type ResultKind =
  | "catalog"
  | "query"
  | "sql"
  | "lookup"
  | "history"
  | "sources"
  | "pending"
  | "write"
  | "resolve"
  | "schema_draft"
  | "channels"
  | "skills"
  | "delete"
  | "artifact_catalog"
  | "artifact_list"
  | "artifact_get"
  | "artifact_write"
  | "artifact_delete";

/** The result kind of each tool. */
export const RESULT_KIND: Readonly<Record<ToolName, ResultKind>> = {
  slot_list: "catalog",
  slot_describe: "catalog",
  slot_definition: "catalog",
  record_read: "query",
  record_sql: "sql",
  record_lookup: "lookup",
  history_show: "history",
  history_as_of: "history",
  history_changes: "history",
  source_find: "sources",
  source_get: "sources",
  pending_list: "pending",
  pending_show: "pending",
  deletion_preview: "sources",
  record_write: "write",
  record_undo: "write",
  record_upsert: "write",
  pending_resolve: "resolve",
  slot_create: "schema_draft",
  slot_change: "schema_draft",
  deletion_apply: "delete",
  channel_list: "channels",
  channel_tables: "channels",
  artifact_blocks: "artifact_catalog",
  artifact_list: "artifact_list",
  artifact_get: "artifact_get",
  artifact_create: "artifact_write",
  artifact_update: "artifact_write",
  artifact_delete: "artifact_delete",
  skill_read: "skills",
};
