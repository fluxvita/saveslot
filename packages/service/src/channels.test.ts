// The channel management operations (linked-tables decision §4): a limited range refused before
// any provider is asked; no provider configured, not reached, too old, as `unavailable` with the
// linked reasons; the parameters; a channel not found; the list and a channel's tables as the
// provider gives them, each table with the linked tables of the caller's slots that point to it.
// Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  createTenant,
  type LinkedProvider,
  schemaDraft,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import type { ServedTenant } from "./callers.ts";
import { channelsList, channelsTables } from "./channels.ts";
import { ContractError } from "./contract-error.ts";

const T = 60_000;
const TENANT = `tn_${"5".repeat(26)}` as const;
const USER = `u_${"1".repeat(26)}`;
const root = mkdtempSync(join(tmpdir(), "saveslot-channels-"));
let store: TenantStore;
beforeAll(async () => {
  store = await testBackend().open({ kind: "pglite", dir: join(root, "t") }, { create: true });
  await createTenant(store, ctx());
}, T);
afterAll(async () => {
  await store?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

function ctx(visibility: unknown = { kind: "all" }) {
  return createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: visibility as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: "2026-12-07T05:00:00.000Z",
    confirmation: null,
  });
}
const SLEEP_TABLE = {
  table: "sleep",
  target: "sleep-v2",
  fields: [{ name: "start_at", type: "zoned_datetime" as const, description: "when it began" }],
  time: { type: "event" as const, field: "start_at" },
  structure_version: "2",
};
const asked: string[] = [];
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  // The table as it was when registered: structure version 1.
  resolve: async () => ({
    outcome: "resolved",
    resolution: {
      fields: SLEEP_TABLE.fields,
      time: SLEEP_TABLE.time,
      structure_version: "1",
    },
  }),
  channels: async () => {
    asked.push("channels");
    return {
      outcome: "channels",
      channels: [{ channel: "ch_watch", name: "Watch", connected: true, tables: ["sleep"] }],
    };
  },
  channelTables: async ({ channel }) => {
    asked.push(`tables ${channel}`);
    if (channel === "ch_gone") return { outcome: "not_found" };
    if (channel === "ch_down") return { outcome: "unreachable", retry_after: 12 };
    if (channel === "ch_old") return { outcome: "unsupported" };
    return { outcome: "tables", tables: [SLEEP_TABLE] };
  },
};
const served = (linked?: LinkedProvider): ServedTenant =>
  ({
    tenant: TENANT,
    store,
    ...(linked !== undefined
      ? { linked: (n: string) => (n === "channels" ? linked : undefined) }
      : {}),
  }) as unknown as ServedTenant;
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => (e instanceof ContractError ? { code: e.code, ...e.detail } : e),
  );

describe("channels.list, channels.tables", () => {
  it(
    "a connection with a limited range: insufficient_scope, all_slots, before any provider is asked",
    async () => {
      asked.length = 0;
      const limited = ctx({ kind: "scoped", slots: [] });
      expect(await refusal(channelsList(served(provider), limited, {}))).toEqual({
        code: "insufficient_scope",
        required_scope: "all_slots",
      });
      expect(
        await refusal(channelsTables(served(provider), limited, { channel: "ch_watch" })),
      ).toEqual({
        code: "insufficient_scope",
        required_scope: "all_slots",
      });
      expect(asked).toEqual([]);
    },
    T,
  );

  it(
    "no provider configured: unavailable, linked_not_configured, no retry_after",
    async () => {
      expect(await refusal(channelsList(served(), ctx(), {}))).toEqual({
        code: "unavailable",
        reason: "linked_not_configured",
      });
    },
    T,
  );

  it(
    "not reached, too old, a channel not found: as the contract gives them",
    async () => {
      expect(
        await refusal(channelsTables(served(provider), ctx(), { channel: "ch_down" })),
      ).toEqual({
        code: "unavailable",
        reason: "linked_unreachable",
        retry_after: 12,
      });
      expect(await refusal(channelsTables(served(provider), ctx(), { channel: "ch_old" }))).toEqual(
        {
          code: "unavailable",
          reason: "linked_unsupported",
        },
      );
      expect(
        await refusal(channelsTables(served(provider), ctx(), { channel: "ch_gone" })),
      ).toEqual({
        code: "not_found",
        reason: "channel",
        param: "channel",
      });
    },
    T,
  );

  it(
    "the parameters: channel required and text; nothing else taken",
    async () => {
      expect(await refusal(channelsTables(served(provider), ctx(), {}))).toMatchObject({
        code: "invalid_argument",
        reason: "missing",
        param: "channel",
      });
      expect(await refusal(channelsTables(served(provider), ctx(), { channel: 7 }))).toMatchObject({
        reason: "malformed",
        param: "channel",
      });
      expect(await refusal(channelsList(served(provider), ctx(), { slot: "x" }))).toMatchObject({
        reason: "malformed",
        param: "slot",
      });
    },
    T,
  );

  it(
    "the list, and a channel's tables, as the provider gives them; none registered in a slot here",
    async () => {
      expect(await channelsList(served(provider), ctx(), {})).toEqual({
        channels: [{ channel: "ch_watch", name: "Watch", connected: true, tables: ["sleep"] }],
      });
      expect(await channelsTables(served(provider), ctx(), { channel: "ch_watch" })).toEqual({
        channel: "ch_watch",
        tables: [
          {
            ...SLEEP_TABLE,
            link: { provider: "channels", target: SLEEP_TABLE.target },
            registered: [],
          },
        ],
      });
    },
    T,
  );

  it(
    "a channel's table registered in a slot: listed with it, marked newer when the source moved on",
    async () => {
      await schemaDraft(
        store,
        ctx(),
        {
          document: {
            slot: "health",
            base_version: null,
            timezone: "UTC",
            tables: [
              {
                name: "runs",
                kind: "base",
                description: "one row per run",
                time: { type: "none" },
                fields: [{ name: "km", type: "decimal", description: "how far" }],
              },
              {
                name: "nights",
                kind: "linked",
                description: "nights, from the watch",
                link: { provider: "channels", target: "sleep-v2" },
              },
            ],
          },
        },
        { linked: (n) => (n === "channels" ? provider : undefined) },
      );
      expect(await channelsTables(served(provider), ctx(), { channel: "ch_watch" })).toEqual({
        channel: "ch_watch",
        tables: [
          {
            ...SLEEP_TABLE,
            link: { provider: "channels", target: SLEEP_TABLE.target },
            registered: [{ slot: "health", table: "nights", structure_version: "1", newer: true }],
          },
        ],
      });
    },
    T,
  );
});
