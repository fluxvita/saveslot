// JSON as written in a text an Agent reads (05-surfaces §5 «JSON source»), from contract-core: the
// MCP surface writes stored data by it, and the kernel measures a schema document's result by the
// same writing (`schemaDocumentBytes`).

export {
  cpOf,
  documentTooLarge,
  escapes,
  inEscapedSet,
  lessThanEscaped,
  POLICY_SETTER_SHOWN,
  SCHEMA_DOCUMENT_ALLOWANCE,
  SHOWN_CHARS,
  schemaDocumentBytes,
  writeJson,
} from "@fluxvita/saveslot-contract-core";
