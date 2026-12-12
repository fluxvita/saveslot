// A connection with the scope `saveslot.artifact` (09-event-format §5.3 «Versions», §1.7). This
// version does not issue it (`ISSUABLE_SCOPES`): the events are written here as a later version
// will write them, through the kernel's option for tests. Its
// registration is written at `v` = 2 and a change of its range at `v` = 3, both of event format
// version 3, so an export holding one says `event_format` 3; a connection without it is written as
// before, and its export says what it said. The log replays either way. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  changeConnectionSlots,
  createOpsContext,
  createTenant,
  exportLog,
  issueConnection,
  loadRsql,
  reconcileLog,
  schemaDraft,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
/** Every scope the event format knows, `saveslot.artifact` included. */
const ALL_SCOPES = [
  "saveslot.read",
  "saveslot.write",
  "saveslot.schema",
  "saveslot.delete",
  "saveslot.artifact",
] as const;
const TENANT = `tn_${"9".repeat(26)}`;
const USER = `u_${"7".repeat(26)}`;

const roots: string[] = [];
const dirOf = (): string => {
  const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-scope-"));
  roots.push(root);
  return join(root, "tenant");
};
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);

let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-12T06:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

/** A new tenant with one slot, open; and that slot's ID. */
async function made(): Promise<{ s: TenantStore; slot: string }> {
  const s = await testBackend().open({ kind: "pglite", dir: dirOf() }, { create: true });
  await createTenant(s, ctx());
  await schemaDraft(s, ctx(), {
    document: {
      slot: "ledger",
      base_version: null,
      timezone: "Asia/Shanghai",
      tables: [
        {
          name: "notes",
          kind: "base",
          description: "one row per note",
          time: { type: "none" },
          fields: [{ name: "text", type: "text", description: "the note" }],
        },
      ],
    },
  });
  const slot = await s.read(
    async (tx) => (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id as string,
  );
  return { s, slot };
}

/** The principal events of the log: type, `v`, and the scopes written. */
const principalEvents = (s: TenantStore) =>
  s.read(async (tx) =>
    (
      await tx.query<{ type: string; header: string; body: string }>(
        `SELECT e.type, e.header, c.body FROM log_events e
           JOIN log_content c ON c.seq = e.seq AND c.path = 'principal'
          WHERE e.type IN ('principal.registered', 'principal.scope_changed') ORDER BY e.seq`,
      )
    ).rows.map((r) => ({
      type: r.type,
      v: (JSON.parse(r.header) as { v: number }).v,
      scopes: (JSON.parse(r.body) as { scopes: string[] }).scopes,
    })),
  );

/** The `event_format` of the export's manifest. */
async function exportedFormat(s: TenantStore): Promise<number> {
  const lines: string[] = [];
  await exportLog(s, ctx(), {}, async (l) => {
    lines.push(l);
  });
  return (JSON.parse(lines[0] as string) as { event_format: number }).event_format;
}

beforeAll(async () => {
  await loadRsql();
}, T);

describe("a connection with saveslot.artifact", () => {
  it(
    "is not issued in this version: refused as an unknown scope, and nothing is written",
    async () => {
      const { s } = await made();
      try {
        const before = await principalEvents(s);
        await expect(
          issueConnection(s, ctx(), {
            name: "laptop",
            scopes: ["saveslot.read", "saveslot.artifact"],
            via: "token",
          }),
        ).rejects.toMatchObject({ code: "invalid_argument", detail: { param: "scopes" } });
        expect(await principalEvents(s)).toEqual(before);
        expect(await exportedFormat(s)).toBeLessThan(3);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "is registered at v = 2 and its range changed at v = 3; the export says event format 3; the log replays",
    async () => {
      const { s, slot } = await made();
      try {
        const before = await exportedFormat(s);
        // Issued as a later version will issue it: this one does not (`ISSUABLE_SCOPES`).
        const c = await issueConnection(
          s,
          ctx(),
          { name: "laptop", scopes: ["saveslot.artifact", "saveslot.read"], via: "token" },
          { issuable: ALL_SCOPES },
        );
        await changeConnectionSlots(s, scratchAnchorStore(), ctx(), {
          id: c.id,
          slots: [slot as never],
        });
        expect(await principalEvents(s)).toEqual([
          // Unique, in the order of the enumeration: saveslot.artifact last.
          { type: "principal.registered", v: 2, scopes: ["saveslot.read", "saveslot.artifact"] },
          { type: "principal.scope_changed", v: 3, scopes: ["saveslot.read", "saveslot.artifact"] },
        ]);
        expect(before).toBeLessThan(3);
        expect(await exportedFormat(s)).toBe(3);

        const scratch = await testBackend().open(
          { kind: "pglite", dir: dirOf() },
          { create: true },
        );
        try {
          expect((await reconcileLog({ live: s, scratch })).mismatches).toEqual([]);
        } finally {
          await scratch.close();
        }
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "a connection without it is written as before, and the export's format does not rise",
    async () => {
      const { s, slot } = await made();
      try {
        const before = await exportedFormat(s);
        const c = await issueConnection(s, ctx(), {
          name: "phone",
          scopes: ["saveslot.read", "saveslot.write"],
          via: "token",
        });
        await changeConnectionSlots(s, scratchAnchorStore(), ctx(), {
          id: c.id,
          slots: [slot as never],
        });
        expect(await principalEvents(s)).toEqual([
          { type: "principal.registered", v: 1, scopes: ["saveslot.read", "saveslot.write"] },
          { type: "principal.scope_changed", v: 2, scopes: ["saveslot.read", "saveslot.write"] },
        ]);
        expect(await exportedFormat(s)).toBe(Math.max(before, 2));
      } finally {
        await s.close();
      }
    },
    T,
  );
});
