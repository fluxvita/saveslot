// HTTP and MCP adapters for saveslot (docs/zh-CN/spec/02-architecture.md §11).

// The base a receipt's link takes, for the daemon's check of SAVESLOT_VIEWER_URL at start.
export { VIEWER_BASE } from "@fluxvita/saveslot-contract";
export * from "./api.ts";
export * from "./idle-connections.ts";
export * from "./local.ts";
export * from "./local-web.ts";
export { createMcpAdapter, handleMcp, type McpAdapter } from "./mcp/handler.ts";
export { NOT_IN_THIS_VERSION, TOOLS, type Tool, type ToolName } from "./mcp/tools.ts";
export * from "./oauth/consent.ts";
export { addressRefused, CLIENT_FETCH_TIMEOUT_MS, clientFetcher } from "./oauth/fetch.ts";
export { artifactInvitationPage } from "./oauth/invite-artifact.ts";
export { INVITE_PATH } from "./oauth/invite-page.ts";
export * from "./oauth/known-apps.ts";
export * from "./oauth/origin.ts";
export * from "./oauth/routes.ts";
export * from "./oauth/texts.ts";
export * from "./oauth/web-page.ts";
export * from "./public-api.ts";
export * from "./request-host.ts";
export * from "./security-headers.ts";
export * from "./status.ts";
export * from "./web.ts";
export * from "./web-files.ts";
