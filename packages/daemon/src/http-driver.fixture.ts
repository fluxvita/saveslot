// The HTTP adapter as the contract suite's driver, and one request on a service's socket: for the
// HTTP cases, and for the operations another surface does not have (05-surfaces §1 «Not in MCP»).

import { request } from "node:http";
import type { Operation } from "@fluxvita/saveslot-service";
import type { Driver, Outcome } from "./contract-suite.fixture.ts";
import { socketFile } from "./service.ts";

export interface Reply {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

/** Where a service listens: the `home` whose socket it is, or a TCP address (the server mode). */
export type Target = string | { readonly host: string; readonly port: number };

/** Where a request to `at` goes, as `node:http`'s `request` takes it. */
export const targetOptions = (at: Target) =>
  typeof at === "string" ? { socketPath: socketFile(at) } : { host: at.host, port: at.port };

/** One request on the socket of the service in `home`, or to its TCP address. */
export function httpRequest(
  home: Target,
  o: {
    method: string;
    path: string;
    token?: string;
    headers?: Record<string, string>;
    /** Text, sent as UTF-8; or bytes, sent as they are. */
    body?: string | Uint8Array;
    socket?: string;
  },
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        ...(o.socket !== undefined ? { socketPath: o.socket } : targetOptions(home)),
        method: o.method,
        path: o.path,
        headers: {
          ...(o.token !== undefined && o.token !== ""
            ? { authorization: `Bearer ${o.token}` }
            : {}),
          ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
          ...(o.headers ?? {}),
        },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8").on("data", (c: string) => {
          body += c;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

/** A header value as its UTF-8 bytes, one character each, as node sends them (05-surfaces §13). */
export const utf8Header = (v: string): string => Buffer.from(v, "utf8").toString("latin1");

const query = (p: Record<string, unknown>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) s.set(k, Array.isArray(v) ? v.join(",") : String(v));
  const t = s.toString();
  return t === "" ? "" : `?${t}`;
};

/**
 * `activity`'s parameters as its query string takes them: positions as `<seq>:<restore_count>`,
 * no mode (the route's), and a `tables` slot in the path.
 */
const activityQuery = (p: Record<string, unknown>): Record<string, unknown> => {
  const { mode, ...rest } = p;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rest)) {
    if (mode === "tables" && k === "slot") continue;
    const pos = v as { seq?: unknown; restore_count?: unknown } | null;
    out[k] =
      (k === "after" || k === "before") && typeof pos === "object" && pos !== null
        ? `${String(pos.seq)}:${String(pos.restore_count)}`
        : v;
  }
  return out;
};

/** The contract's operations over HTTP (05-surfaces §14, §15), on the service at `home()`. */
export const httpDriver =
  (home: () => Target): Driver =>
  async (credential, operation: Operation, params, o = {}) => {
    const headers: Record<string, string> = {
      ...(o.task !== undefined ? { "x-task-id": utf8Header(o.task) } : {}),
      ...(o.idempotencyKey !== undefined
        ? { "idempotency-key": utf8Header(o.idempotencyKey) }
        : {}),
    };
    const { id, ...rest } = params as { id?: string } & Record<string, unknown>;
    const at: Record<Operation, { method: string; path: string; body?: true }> = {
      catalog: { method: "GET", path: "/v1/slots" },
      query: { method: "POST", path: "/v1/query", body: true },
      history: { method: "POST", path: "/v1/history", body: true },
      sql: { method: "POST", path: "/v1/sql", body: true },
      lookup: { method: "POST", path: "/v1/lookup", body: true },
      pending: { method: "GET", path: id !== undefined ? `/v1/pending/${id}` : "/v1/pending" },
      sources: {
        method: "GET",
        path: rest["mode"] === "get" ? `/v1/sources/${id}` : "/v1/sources",
      },
      "policy.get": { method: "GET", path: `/v1/slots/${String(rest["slot"])}/policy` },
      "channels.list": { method: "GET", path: "/v1/channels" },
      skills: {
        method: "GET",
        path: id !== undefined ? `/v1/skills/${encodeURIComponent(id)}` : "/v1/skills",
      },
      "channels.tables": {
        method: "GET",
        path: `/v1/channels/${encodeURIComponent(String(rest["channel"]))}/tables`,
      },
      "policy.set": {
        method: "PUT",
        path: `/v1/slots/${String(rest["slot"])}/policy`,
        body: true,
      },
      deletion_preview: { method: "POST", path: "/v1/deletions/preview", body: true },
      delete: { method: "POST", path: "/v1/deletions", body: true },
      write: { method: "POST", path: "/v1/writes", body: true },
      resolve: { method: "POST", path: `/v1/pending/${id}/resolution`, body: true },
      schema_draft: { method: "POST", path: "/v1/drafts", body: true },
      "connections.issue": { method: "POST", path: "/v1/connections", body: true },
      "connections.list": { method: "GET", path: "/v1/connections" },
      // The Artifact endpoints (05-surfaces §14).
      "artifact.catalog": { method: "GET", path: "/v1/artifacts/catalog" },
      "artifact.list": { method: "GET", path: "/v1/artifacts" },
      "artifact.get": { method: "GET", path: `/v1/artifacts/${String(rest["artifact"])}` },
      "artifact.evaluate": {
        method: "POST",
        path: `/v1/artifacts/${String(rest["artifact"])}/evaluate`,
        body: true,
      },
      "artifact.create": { method: "POST", path: "/v1/artifacts", body: true },
      "artifact.update": {
        method: "PATCH",
        path: `/v1/artifacts/${String(rest["artifact"])}`,
        body: true,
      },
      "artifact.restore": {
        method: "POST",
        path: `/v1/artifacts/${String(rest["artifact"])}/restore`,
        body: true,
      },
      "artifact.delete": { method: "DELETE", path: `/v1/artifacts/${String(rest["artifact"])}` },
      "artifact.shares": { method: "GET", path: `/v1/artifacts/${id}/shares` },
      "artifact.share": { method: "POST", path: `/v1/artifacts/${id}/shares`, body: true },
      "artifact.share_preview": {
        method: "POST",
        path: `/v1/artifacts/${id}/shares/preview`,
        body: true,
      },
      "artifact.unshare": {
        method: "DELETE",
        path: `/v1/artifacts/${id}/shares/${String(rest["share"])}`,
      },
      "artifact.link": { method: "POST", path: `/v1/artifacts/${id}/link` },
      "artifact.reset_link": { method: "POST", path: `/v1/artifacts/${id}/link/reset` },
      "artifact.publish": { method: "POST", path: `/v1/artifacts/${id}/public`, body: true },
      "artifact.unpublish": { method: "DELETE", path: `/v1/artifacts/${id}/public` },
      "shared.list": { method: "GET", path: "/v1/shared" },
      "shared.open": { method: "POST", path: "/v1/shared/open" },
      "shared.evaluate": {
        method: "POST",
        path: `/v1/shared/${String(rest["share"])}/evaluate`,
        body: true,
      },
      "artifact.health": {
        method: "GET",
        path: `/v1/artifacts/${String(rest["artifact"])}/health`,
      },
      "connections.update": { method: "PATCH", path: `/v1/connections/${id}`, body: true },
      "connections.revoke": { method: "DELETE", path: `/v1/connections/${id}` },
      "slots.remove": { method: "DELETE", path: `/v1/slots/${String(rest["slot_id"])}` },
      "slots.cancel_deletion": {
        method: "POST",
        path: `/v1/deletions/${String(rest["deletion"])}/cancellation`,
      },
      "slots.list_deletions": { method: "GET", path: "/v1/deletions" },
      "deletions.overdue": { method: "GET", path: "/v1/deletions/overdue" },
      "reads.list": { method: "GET", path: "/v1/reads" },
      // The feed, or a slot's tables (05-surfaces section 14): the mode is the route's.
      activity: {
        method: "GET",
        path:
          rest["mode"] === "tables"
            ? `/v1/slots/${String(rest["slot"])}/activity/tables`
            : "/v1/activity",
      },
      "log.verify": { method: "GET", path: "/v1/log/verify" },
      "tenants.list": { method: "GET", path: "/v1/tenants" },
      "tenants.rename": { method: "PATCH", path: "/v1/tenant", body: true },
      "log.end": { method: "GET", path: "/v1/log/end" },
      "values.repair": { method: "POST", path: "/v1/values/repair", body: true },
      // A stream, not a JSON answer: the cases that use it read the body themselves.
      export: { method: "GET", path: "/v1/export" },
    };
    const r = at[operation];
    const inPath = [
      "pending",
      "resolve",
      "connections.update",
      "connections.revoke",
      "sources",
      "skills",
    ].includes(operation);
    const { slot_id: _slot, ...withoutSlot } = rest;
    // The sources' mode is the route's: a list, a search (by `q`), or one by its ID.
    const { mode: _mode, ...withoutMode } = rest;
    const { slot: _named, ...withoutSlotName } = rest;
    // An Artifact's ID is in the path, never in the body or the query as well.
    const { artifact: _artifact, ...withoutArtifact } = rest;
    const { share: _share, invitation: _invitation, ...withoutShare } = rest;
    const p =
      operation === "artifact.unshare" || operation === "shared.evaluate"
        ? withoutShare
        : operation.startsWith("artifact.") && operation !== "artifact.list"
          ? operation === "artifact.catalog" || operation === "artifact.create"
            ? (params as Record<string, unknown>)
            : withoutArtifact
          : operation === "slots.remove"
            ? withoutSlot
            : operation === "slots.cancel_deletion"
              ? (({ deletion: _, ...x }) => x)(rest)
              : operation === "activity"
                ? activityQuery(rest)
                : operation === "sources"
                  ? withoutMode
                  : operation === "policy.get" || operation === "policy.set"
                    ? withoutSlotName
                    : inPath
                      ? rest
                      : (params as Record<string, unknown>);
    const reply = await httpRequest(home(), {
      method: r.method,
      path: r.body ? r.path : `${r.path}${query(p)}`,
      token: credential,
      headers,
      ...(r.body ? { body: JSON.stringify(p) } : {}),
    });
    const json = JSON.parse(reply.body) as Record<string, unknown>;
    // 202: a confirmed deletion (05-surfaces §15); every other result 200.
    if (reply.status === 200 || reply.status === 202) return { result: json };
    const { message: _, ...error } = json["error"] as Record<string, unknown>;
    return { error } as Outcome;
  };
