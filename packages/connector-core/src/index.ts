// connector-core: keeps what connectors report, per account, in a database of its own, and syncs
// the parts a slot subscribes to into that slot over the service's HTTP API. A host server creates
// it with `createConnectorCore` and mounts `handle` where connectors reach it.

export {
  type ConnectionView,
  type ConnectorCore,
  type ConnectorCoreOptions,
  createConnectorCore,
  type RecordsPage,
  type RecordsQuery,
  type RecordView,
  type SkippedRecord,
  type SourceAccountView,
  type SubscribeRequest,
  type SubscriptionView,
  type SyncedEvent,
  type TableCounts,
} from "./core.ts";
export {
  type CoreDatabase,
  type PgliteLike,
  type PgPoolLike,
  pgliteDatabase,
  pgPoolDatabase,
  type Queryable,
} from "./database.ts";
export {
  type CatalogEntry,
  type ChannelsView,
  type ChannelTable,
  type ChannelTablesView,
  type ConnectableChannel,
  type ConnectedChannel,
  defaultWindowHours,
  formatTarget,
  LINKED_CALLS,
  LINKED_INTERFACE_VERSIONS,
  type LinkedCall,
  type LinkedCaller,
  type LinkedCapabilities,
  type LinkedField,
  type LinkedOptions,
  type LinkedProvider,
  type LinkedTime,
  MAX_READ_ROWS,
  parseTarget,
  type ReadPolicy,
  type ReadPolicyInput,
  type ReadRequest,
  type ReadResult,
  type Refusal,
  type RegisteredCheck,
  type RegisteredLink,
  type ResolvedTable,
  type ResolveRequest,
  type ResolveResult,
  structureVersion,
  TARGET_FORMAT,
  type TargetParts,
  WINDOW_ROW_BUDGET,
  type Withheld,
  type Withholding,
} from "./linked.ts";
export { LINKED_TEXT_MAX } from "./linked-http.ts";
export {
  CoreError,
  displayName,
  type FieldDocument,
  type Labels,
  type TableDocument,
} from "./model.ts";
export { ORIGIN_FIELD, type SaveslotEndpoint } from "./sync.ts";
