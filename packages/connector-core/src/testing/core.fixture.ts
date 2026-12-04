// What the tests of connector-core share: a core on a fresh PGlite, raw calls to its gateway as a
// connector makes them, and a connector's layout of a phone's sleep records.

import { PGlite } from "@electric-sql/pglite";
import {
  type ConnectorCore,
  type ConnectorCoreOptions,
  createConnectorCore,
  pgliteDatabase,
} from "../index.ts";

/** The key the tests seal with. */
export const KEY = new Uint8Array(32).fill(7);

/** A clock the test moves. */
export interface Clock {
  now: Date;
  advance(ms: number): void;
}

export function clock(start = "2026-12-01T08:00:00Z"): Clock {
  const c: Clock = {
    now: new Date(start),
    advance(ms) {
      c.now = new Date(c.now.getTime() + ms);
    },
  };
  return c;
}

/** A core on a new in-memory PGlite, migrated. Its service is unreachable unless given. */
export async function newCore(
  options: Partial<ConnectorCoreOptions> = {},
): Promise<{ core: ConnectorCore; pg: PGlite }> {
  const pg = new PGlite();
  const core = createConnectorCore({
    database: pgliteDatabase(pg),
    key: KEY,
    saveslot: {
      baseUrl: "http://saveslot.invalid/",
      fetch: () => Promise.reject(new Error("no service in this test")),
    },
    ...options,
  });
  await core.migrate();
  return { core, pg };
}

export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

/** A call to the gateway as a connector makes it, mounted under `/connector/`. */
export async function call(
  core: ConnectorCore,
  method: string,
  path: string,
  options: {
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
    rawBody?: string;
  } = {},
): Promise<Reply> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.token !== undefined) headers["authorization"] = `Bearer ${options.token}`;
  const body =
    options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await core.handle(
    new Request(`http://host.local/connector${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
    }),
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** The sleep table of a phone's health store. */
export const sleepTable = (name = "sleep") => ({
  name,
  kind: "base",
  description: "One night's sleep",
  time: { type: "event", field: "started_at" },
  fields: [
    { name: "record_id", type: "text", required: true, description: "The store's ID" },
    { name: "started_at", type: "zoned_datetime", required: true, description: "When it started" },
    { name: "minutes", type: "integer", description: "How long" },
    { name: "app", type: "text", description: "The app that wrote it" },
  ],
  external_key: ["record_id"],
});

/** A draft document that creates a layout. */
export const layoutDocument = (
  slot = "health",
  tables: unknown[] = [sleepTable()],
  extra: Record<string, unknown> = {},
) => ({
  document: { slot, base_version: null, timezone: "Asia/Shanghai", tables, ...extra },
});

/** One night, as a write op by source key. */
export const nightOp = (id: string, set: Record<string, unknown> = {}, table = "health.sleep") => ({
  intent: "update",
  table,
  external_key: { record_id: id },
  set: { started_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]", minutes: 420, ...set },
});

export const revokeOp = (id: string, table = "health.sleep") => ({
  intent: "revoke",
  table,
  external_key: { record_id: id },
});

/** Connects an installation of `account` and declares the health layout with it. */
export async function connected(
  core: ConnectorCore,
  account = "acc_ada",
  installation = "inst_pixel",
  source = "health-connect",
): Promise<{ token: string; connection: string; sourceAccount: string }> {
  const { token, connection } = await core.connect({
    account,
    source,
    installation,
    label: "Pixel 9a",
  });
  const slot = await call(core, "GET", "/v1/slots/health", { token });
  if (slot.status === 404) {
    const made = await call(core, "POST", "/v1/drafts", { token, body: layoutDocument() });
    if (made.status !== 200) throw new Error(`draft: ${JSON.stringify(made.body)}`);
  }
  return { token, connection: connection.id, sourceAccount: connection.sourceAccount };
}

/** A write of `ops` that must succeed; its receipt. */
export async function write(
  core: ConnectorCore,
  token: string,
  ops: unknown[],
  key?: string,
): Promise<Record<string, unknown>> {
  const r = await call(core, "POST", "/v1/writes", {
    token,
    body: { ops },
    ...(key === undefined ? {} : { headers: { "idempotency-key": key } }),
  });
  if (r.status !== 200) throw new Error(`write: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
