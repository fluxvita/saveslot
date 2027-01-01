// The saveslot service layer (docs/zh-CN/spec/02-architecture.md §5).

// The block catalog, for a surface that writes it as saveslot's own text (05-surfaces §6).
export { catalog as blockCatalog } from "@fluxvita/saveslot-artifact";
export {
  byPrincipalKind,
  countOthersAtWork,
  hasSlotIdShape,
  isJsonNumber,
  keepNumberText,
  type LinkedProviders,
  linkedProviders,
  takingTurns,
} from "@fluxvita/saveslot-kernel";
export * from "./activity-waits.ts";
export * from "./admission.ts";
export * from "./app-storage.ts";
export * from "./artifact-register.ts";
export * from "./artifact-register-file.ts";
export * from "./artifact-register-server.ts";
export * from "./artifact-requests.ts";
export * from "./artifact-settle.ts";
export { type PublicAnswer, PublicView } from "./artifacts/public-view.ts";
export { ArtifactPublishing } from "./artifacts/publishing.ts";
export { artifactAccess } from "./artifacts/share-access.ts";
export * from "./artifacts/share-open.ts";
export * from "./artifacts/shared.ts";
export { SharedViews } from "./artifacts/shared-views.ts";
export * from "./artifacts/sharing.ts";
export * from "./artifacts/sharing-operations.ts";
export type { WriteExtras } from "./artifacts/writes.ts";
export * from "./asked-operations.ts";
export * from "./auth.ts";
export * from "./call-records.ts";
export * from "./caller-source.ts";
export * from "./callers.ts";
export * from "./calls.ts";
export { CHANNELS_PROVIDER } from "./channels.ts";
export * from "./config-fingerprint.ts";
export * from "./confirmations.ts";
export * from "./contract-error.ts";
export * from "./control-downgrade.ts";
export * from "./control-files.ts";
export * from "./control-plane.ts";
export * from "./control-table-formats.ts";
export * from "./control-tables.ts";
export * from "./credentials.ts";
export * from "./cursor.ts";
export * from "./deletion-deferred.ts";
export * from "./derived-check.ts";
export * from "./external-config.ts";
export * from "./external-identity.ts";
export * from "./identity.ts";
export * from "./import-holders.ts";
export * from "./invitation-access.ts";
export type { InvitationKind } from "./invitation-tables.ts";
export * from "./invitations.ts";
export { label } from "./label.ts";
export * from "./left-check.ts";
export * from "./linked-http.ts";
export * from "./local-accounts.ts";
export * from "./local-backup.ts";
export * from "./local-connections.ts";
export * from "./local-identity.ts";
export * from "./local-import.ts";
export * from "./local-init.ts";
export * from "./local-tenant.ts";
export * from "./local-web-sessions.ts";
export * from "./oauth-assertion.ts";
export * from "./oauth-audience.ts";
export * from "./oauth-authorize.ts";
export * from "./oauth-client.ts";
export * from "./oauth-client-limits.ts";
export * from "./oauth-device.ts";
export * from "./oauth-refresh.ts";
export * from "./oauth-registration.ts";
export * from "./oauth-server.ts";
export * from "./oauth-store.ts";
export * from "./operations.ts";
export * from "./pending-operations.ts";
export * from "./rate-limit.ts";
export * from "./recent-login.ts";
export * from "./reconcile.ts";
export * from "./recorded-operations.ts";
export * from "./registry-mismatch.ts";
export * from "./request-id.ts";
export * from "./request-source.ts";
export * from "./residue-clean-up.ts";
export * from "./residue-runner.ts";
export * from "./secret-file.ts";
export * from "./server-auth.ts";
export * from "./server-callers.ts";
export * from "./server-connections.ts";
export * from "./server-control-plane.ts";
export * from "./server-import.ts";
export * from "./server-import-request.ts";
export * from "./server-restore.ts";
export * from "./server-tenant.ts";
export { type ReleasedSkill, releasedSkill, releasedSkills } from "./skills.ts";
export * from "./slot-deletions.ts";
export * from "./slot-list.ts";
export * from "./sql-role.ts";
export * from "./tenant-deletion.ts";
export * from "./tenant-pool.ts";
export * from "./tokens.ts";
export { VIEW_CREDENTIAL_PURPOSE } from "./view-credential.ts";
export * from "./web-sessions.ts";
