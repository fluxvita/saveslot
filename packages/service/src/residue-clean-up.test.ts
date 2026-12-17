// The residue clean-up as the host runs it: logged when not done, naming why and what held it
// (02-architecture §7 «Physical erasure on time», §9 «The service log» `residue_cleanup_not_done`); nothing logged
// when done or stopped. The backend's outcome is stood in for: what it does is its own tests'.

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  type PurgeOutcome,
  PurgePermissionError,
  residueStatus,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { cleanUpResidue } from "./residue-clean-up.ts";

const T = 60_000;
const TENANT = `tn_${"7".repeat(26)}`;
const root = mkdtempSync(join(tmpdir(), "sst-residue-"));
const open: TenantStore[] = [];
let n = 0;
afterAll(async () => {
  for (const s of open) await s.close().catch(() => {});
  await rm(root, { recursive: true, force: true });
});

const system = () =>
  createOpsContext({
    tenant: TENANT,
    actor: "system",
    trigger: "purgeResidue",
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 0,
    idempotency_key_window: 0,
    now: "2026-12-05T08:00:00.000Z",
    confirmation: null,
  });

/** A store with one stand-in tombstone (of no slot, clearing nothing), whose clean-up answers `outcome`. */
async function storeAnswering(outcome: PurgeOutcome): Promise<TenantStore> {
  const real = await testBackend().open(
    { kind: "pglite", dir: join(root, String(n++)) },
    { create: true },
  );
  open.push(real);
  await real.write(async (tx) => {
    const seq = Number(
      (await tx.query<{ n: string }>("SELECT coalesce(max(seq), 0) + 1 AS n FROM log_events"))
        .rows[0]?.n,
    );
    await tx.query(
      `INSERT INTO log_events (seq, header, header_hash_text, type, actor, at, op, slot)
       VALUES ($1, '{}', 'h', 'deletion.executed', 'system', '2026-12-05T07:00:00.000Z', $1, NULL)`,
      [seq],
    );
    await tx.query(
      "INSERT INTO log_content (seq, path, body, checksum_text) VALUES ($1, 'positions', '[]', 'x')",
      [seq],
    );
  });
  return new Proxy(real, {
    get(target, k) {
      if (k === "purgeResidue") return async () => outcome;
      const v = Reflect.get(target, k, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as TenantStore;
}

/** What `cleanUpResidue` logs for a store answering `outcome`, and its result. */
async function logged(outcome: PurgeOutcome, signal?: AbortSignal) {
  const store = await storeAnswering(outcome);
  const events: [string, Readonly<Record<string, string>>][] = [];
  const r = await cleanUpResidue({
    store,
    ctx: system(),
    tenant: TENANT,
    warn: (e, f) => events.push([e, f]),
    ...(signal !== undefined ? { signal } : {}),
  });
  return { r, events, store };
}

describe("cleanUpResidue", () => {
  it(
    "a wait that ran out: residue_cleanup_not_done, naming what held it, and when to try again",
    async () => {
      const { r, events, store } = await logged({
        ok: false,
        why: "snapshot_timeout",
        holders: [
          {
            kind: "session",
            database: "tn_other",
            pid: 4242,
            since: "2026-12-05T07:59:00.000000Z",
          },
          { kind: "slot", name: "cdc", pid: 77 },
        ],
      });
      expect(r).toMatchObject({ outcome: "not_done", why: "snapshot_timeout" });
      expect(events).toEqual([
        [
          "residue_cleanup_not_done",
          {
            tenant: TENANT,
            why: "snapshot_timeout",
            from: expect.stringMatching(/^[0-9]+$/),
            next_at: "2026-12-05T08:01:00.000Z",
            holders:
              "session database=tn_other pid=4242 since=2026-12-05T07:59:00.000000Z; slot database=(none) pid=77 name=cdc",
          },
        ],
      ]);
      // The same, for status and doctor.
      expect(residueStatus(store)).toMatchObject({
        why: "snapshot_timeout",
        holders: expect.any(Array),
      });
    },
    T,
  );

  it(
    "a view the wait could not read: residue_cleanup_not_done with the view and its SQLSTATE",
    async () => {
      const { events } = await logged({
        ok: false,
        why: "horizon_unreadable",
        view: "pg_replication_slots",
        sqlState: "42501",
      });
      expect(events).toEqual([
        [
          "residue_cleanup_not_done",
          expect.objectContaining({
            why: "horizon_unreadable",
            view: "pg_replication_slots",
            sql_state: "42501",
          }),
        ],
      ]);
      expect(events[0]?.[1]).not.toHaveProperty("holders");
    },
    T,
  );

  it(
    "refused for want of a grant: residue_cleanup_not_done naming every item missing, logged the first time only",
    async () => {
      const store = await storeAnswering({ ok: true });
      // The backend refuses at its start, naming what is missing.
      const refusing = new Proxy(store, {
        get(target, k) {
          if (k === "purgeResidue") {
            return async () => {
              throw new PurgePermissionError("not in place here", "grants", {
                missing: ["pg_maintain", "wal_recycle"],
              });
            };
          }
          const v = Reflect.get(target, k, target);
          return typeof v === "function" ? v.bind(target) : v;
        },
      }) as TenantStore;
      const events: [string, Readonly<Record<string, string>>][] = [];
      const run = () =>
        cleanUpResidue({
          store: refusing,
          ctx: system(),
          tenant: TENANT,
          warn: (e, f) => events.push([e, f]),
        });
      expect(await run()).toMatchObject({ outcome: "not_done", why: "purge_permission" });
      expect(events).toEqual([
        [
          "residue_cleanup_not_done",
          {
            tenant: TENANT,
            why: "purge_permission",
            from: expect.stringMatching(/^[0-9]+$/),
            step: "grants",
            missing: "pg_maintain,wal_recycle",
          },
        ],
      ]);
      // Asked again on the same store: the same answer, not logged again.
      expect(await run()).toMatchObject({ outcome: "not_done", why: "purge_permission" });
      expect(events).toHaveLength(1);
    },
    T,
  );

  it(
    "done, or stopped going down: nothing logged",
    async () => {
      expect((await logged({ ok: true })).events).toEqual([]);
      expect((await logged({ ok: false, why: "stopped" })).events).toEqual([]);
    },
    T,
  );
});
