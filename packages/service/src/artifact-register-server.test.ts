// The Artifact deletion register in server mode (12-artifacts/04-lifecycle §2): two tables of the
// control database, made at format 5 and by the step from 4; its writes as the file's.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { upgradeTableGroup } from "./control-tables.ts";
import {
  CONTROL_FORMAT,
  CONTROL_TABLES,
  initControlPlane,
  openControlPlane,
} from "./server-control-plane.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-register-server-"));
const open: TenantStore[] = [];
afterAll(async () => {
  for (const s of open.splice(0)) await s.close().catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);
let n = 0;
const database = async (): Promise<TenantStore> => {
  const db = await testBackend().open(
    { kind: "pglite", dir: join(root, String(n++)) },
    { create: true },
  );
  open.push(db);
  return db;
};

const T1 = `tn_${"1".repeat(26)}`;
const T2 = `tn_${"2".repeat(26)}`;
const A = `ar_${"A".repeat(16)}`;
const B = `ar_${"B".repeat(16)}`;
const AT = "2026-12-12T09:00:00.000Z";

describe("the Artifact deletion register in the control database", () => {
  it(
    "a tenant never written reads as empty; entries added, replaced and removed, in order; the count only rises",
    async () => {
      const cp = await initControlPlane(await database());
      const r = cp.artifactRegister;
      expect(CONTROL_FORMAT).toBe(5);
      expect(await r.read(T1)).toEqual({ redeletedUpTo: 0, entries: [] });
      await r.put(T1, { artifact: B, at: AT, attempt: "a1", state: "intent" });
      await r.put(T1, { artifact: A, at: AT, attempt: "a1", state: "intent" });
      await r.put(T1, { artifact: B, at: AT, attempt: "a1", state: "deleted" });
      await r.put(T2, { artifact: A, at: AT, attempt: "a1", state: "deleted" });
      await r.remove(T1, A);
      await r.remove(T1, A);
      await r.setRedeletedUpTo(T1, 3);
      await r.setRedeletedUpTo(T1, 2);
      expect(await r.read(T1)).toEqual({
        redeletedUpTo: 3,
        entries: [{ artifact: B, at: AT, attempt: "a1", state: "deleted" }],
      });
      expect(await r.read(T2)).toEqual({
        redeletedUpTo: 0,
        entries: [{ artifact: A, at: AT, attempt: "a1", state: "deleted" }],
      });
    },
    T,
  );

  it(
    "a deleted entry stays: a later put of the same Artifact does not replace it; an intent is replaced",
    async () => {
      const r = (await initControlPlane(await database())).artifactRegister;
      await r.put(T1, { artifact: A, at: AT, attempt: "a1", state: "deleted" });
      await r.put(T1, {
        artifact: A,
        at: "2026-12-12T09:05:00.000Z",
        attempt: "a1",
        state: "intent",
      });
      await r.put(T1, { artifact: B, at: AT, attempt: "a1", state: "intent" });
      await r.put(T1, {
        artifact: B,
        at: "2026-12-12T09:05:00.000Z",
        attempt: "a1",
        state: "intent",
      });
      expect((await r.read(T1)).entries).toEqual([
        { artifact: A, at: AT, attempt: "a1", state: "deleted" },
        { artifact: B, at: "2026-12-12T09:05:00.000Z", attempt: "a1", state: "intent" },
      ]);
    },
    T,
  );

  it(
    "the step from control format 4 adds the two tables, empty, and nothing else",
    async () => {
      const db = await database();
      await initControlPlane(db);
      // Taken back to format 4: the two tables dropped, the format set.
      await db.write((tx) =>
        tx.exec(
          "DROP TABLE anchor_artifact_deletions; DROP TABLE anchor_artifacts; UPDATE control_meta SET value = '4' WHERE key = 'format'",
        ),
      );
      await upgradeTableGroup(db, CONTROL_TABLES);
      const cp = await openControlPlane(db);
      expect(await cp.artifactRegister.read(T1)).toEqual({ redeletedUpTo: 0, entries: [] });
      await cp.artifactRegister.put(T1, { artifact: A, at: AT, attempt: "a1", state: "deleted" });
      expect((await cp.artifactRegister.read(T1)).entries).toHaveLength(1);
    },
    T,
  );
});
