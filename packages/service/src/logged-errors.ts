// The error classes whose names the service log may carry (02-architecture §9 «调用记录», «服务日志»):
// the kernel's, the service's and the stores' own, and JavaScript's and the database driver's
// standard ones. Any other name is logged as `other`: a provider of linked tables runs in the same
// process and may throw an error named anything, and its text never reaches the log. A test reads
// the sources and fails when a class of ours is missing here, so the list cannot fall behind.

/** Classes of saveslot's own packages (kernel, service, schema-core, contract-core, the stores). */
export const OWN_ERROR_CLASSES: ReadonlySet<string> = new Set([
  "AlreadyInitialized",
  "AnchorStoreError",
  "ApplyError",
  "ClientError",
  "ConfigFingerprintMismatch",
  "ConfigFingerprintNotRecorded",
  "ControlFileError",
  "ControlPlaneError",
  "CredentialsCorrupt",
  "CursorKeysCorrupt",
  "DataDirNotEmpty",
  "ErrnoError",
  "ExportError",
  "ExternalLoginError",
  "FieldVisibilityNotImplemented",
  "FillFailed",
  "FormError",
  "Gone",
  "HandleKeyFileError",
  "ImportEventError",
  "ImportHoldLost",
  "ImportInProgress",
  "ImportLineTooLarge",
  "ImportRejected",
  "JcsError",
  "JudgeError",
  "LayoutError",
  "LinkedResolutionMalformed",
  "LocalAccountsError",
  "LocalBackupError",
  "LocalTenantError",
  "LogAppendError",
  "LostConnectionOf",
  "MigrationFailed",
  "NeedsTrial",
  "NothingKept",
  "OpsContextError",
  "PasswordChecksBusy",
  "PgliteStoreError",
  "PostgresStoreError",
  "PurgePermissionError",
  "PurgeRunningError",
  "ReadNotRecorded",
  "RebuildError",
  "RebuildFailed",
  "Refused",
  "RegistrationError",
  "RestoreError",
  "RetryOnLostConnection",
  "RsqlError",
  "RuleEvaluationError",
  "SchemaDraftError",
  "SecretFileError",
  "ServerRestoreError",
  "ServerTenantError",
  "ServiceRunning",
  "SqlInvalid",
  "SqlNotImplemented",
  "SqlRuntime",
  "SyntaxFailure",
  "SyntaxRuleError",
  "TableFormatError",
  "TenantPoolError",
  "TokenError",
  "UpgradeStepError",
  "UserSessionError",
  "WorkerError",
  "WriteError",
]);

/** Standard error names: JavaScript's, the PostgreSQL driver's, the platform's. */
const STANDARD_ERRORS: ReadonlySet<string> = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "EvalError",
  "URIError",
  "AggregateError",
  "DatabaseError",
  "AbortError",
  "TimeoutError",
]);

/** An error's name for the log: its class's when it is one of ours or a standard one, else `other`. */
export function loggedName(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  return OWN_ERROR_CLASSES.has(e.name) || STANDARD_ERRORS.has(e.name) ? e.name : "other";
}
