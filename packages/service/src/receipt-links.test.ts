// A receipt's `link` to the viewer's page of what it touched (13-web-viewer/01-origins §2;
// 04-contract-types `WriteResult.link`, `SchemaDraftResult.link`): built from the configuration and
// IDs only, through the operations as a local user session calls them. Stored text that holds an
// address never reaches it. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StorageBackend } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import type { ServedTenant } from "./callers.ts";
import { CursorKeys } from "./cursor.ts";
import { type HomeLock, initLocalHome } from "./local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "./local-tenant.ts";
import { runOperation } from "./operations.ts";

type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-22T09:00:00.000Z";
const BASE = "https://app.example.com/view";
const EVIL = "https://attacker.example/x";
const root = mkdtempSync(join(tmpdir(), "saveslot-receipt-links-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

let t: LocalTenant;
let keys: CursorKeys;
let slotId = "";

const table = (name: string) => ({
  name,
  kind: "base",
  description: `one row per ${name}; see ${EVIL}`,
  aliases: [EVIL],
  time: { type: "none" },
  fields: [{ name: "text", type: "text", description: `what is on it, as at ${EVIL}` }],
});

/** Server mode with a base (a function), local mode, or server mode without one. */
type Mode = ((path: string) => string) | "local" | undefined;
const served = (mode: Mode): ServedTenant => ({
  tenant: t.tenant,
  store: t.store,
  anchor: t.anchor,
  connections: {} as never,
  ...(mode === "local" ? { local: true as const } : mode !== undefined ? { viewer: mode } : {}),
});
const server = (path: string) => `${BASE}${path}`;

let tasks = 0;
const op = (
  operation: string,
  params: Record<string, unknown>,
  mode?: Mode,
  task = `task-${++tasks}`,
): Promise<Loose> =>
  runOperation({
    tenant: served(mode),
    cursors: keys,
    operation: operation as never,
    call: { ctx: { ...localUserContext(t, { now: NOW }), task }, params, scopes: [] },
    warn: () => {},
  });

const insert = (tb: string, text: string) => ({
  table: `notes.${tb}`,
  intent: "insert",
  set: { text },
});
const write = (ops: object[]) => ({
  sv: 1,
  evidence: [{ kind: "user_message", text: `it says ${EVIL}` }],
  ops,
});
const ROW = "r_[0-9A-HJKMNP-TV-Z]{26}";

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
}, T);

afterAll(async () => {
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);

describe("a receipt's link", () => {
  it(
    "slot_create links to the slot, whatever its tables' descriptions and aliases hold",
    async () => {
      const made = await op(
        "schema_draft",
        {
          document: {
            slot: "notes",
            base_version: null,
            timezone: "UTC",
            tables: [table("pages"), table("tags")],
          },
        },
        server,
      );
      slotId = made.slot_id;
      expect(made.link).toBe(`${BASE}/slots/${slotId}`);
    },
    T,
  );

  it(
    "one row: the record, built from IDs only though the value and evidence hold an address",
    async () => {
      const r = await op("write", write([insert("pages", EVIL)]), server);
      const row = r.ops[0].target.row;
      expect(r.link).toMatch(new RegExp(`^${BASE}/slots/${slotId}/tables/t[0-9]+/rows/${ROW}$`));
      expect(r.link.endsWith(`/rows/${row}`)).toBe(true);
      expect(r.link).not.toContain("attacker");
    },
    T,
  );

  it(
    "several rows of one table: the table; rows of two tables: the slot",
    async () => {
      const one = await op("write", write([insert("pages", "a"), insert("pages", "b")]), server);
      expect(one.link).toMatch(new RegExp(`^${BASE}/slots/${slotId}/tables/t[0-9]+$`));
      const two = await op("write", write([insert("pages", "c"), insert("tags", "d")]), server);
      expect(two.link).toBe(`${BASE}/slots/${slotId}`);
    },
    T,
  );

  it(
    "local mode: no link, the page's address alone as path",
    async () => {
      const r = await op("write", write([insert("tags", "e")]), "local");
      expect(r.link).toBeUndefined();
      expect(r.path).toMatch(new RegExp(`^/slots/${slotId}/tables/t[0-9]+/rows/${ROW}$`));
      const d = await op(
        "schema_draft",
        {
          document: {
            slot: "local_notes",
            base_version: null,
            timezone: "UTC",
            tables: [table("pages")],
          },
        },
        "local",
      );
      expect([d.link, d.path]).toEqual([undefined, `/slots/${d.slot_id}`]);
    },
    T,
  );

  it(
    "no address configured: no link",
    async () => {
      const r = await op("write", write([insert("tags", "f")]));
      expect([r.link, r.path]).toEqual([undefined, undefined]);
    },
    T,
  );

  it(
    "a replay gives it as the configuration is at the replay",
    async () => {
      const params = write([insert("tags", "g")]);
      const first = await op("write", params, undefined, "replay");
      expect(first.link).toBeUndefined();
      const again = await op("write", params, server, "replay");
      expect(again.replayed).toBe(true);
      expect(again.link).toMatch(
        new RegExp(`^${BASE}/slots/${slotId}/tables/t[0-9]+/rows/${ROW}$`),
      );
    },
    T,
  );
});
