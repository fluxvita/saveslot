// The Artifact deletion register settled when a tenant is opened (12-artifacts/04-lifecycle §2
// «When a tenant is opened»): reconciliation when no restore came between, re-deletion by the
// register when one did, and a stop half way done again to the same end. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { APP_SCHEMA, openAppStorage, withAppStorage } from "./app-storage.ts";
import type { ArtifactRegister } from "./artifact-register.ts";
import { artifactRegisterFile, FileArtifactRegister } from "./artifact-register-file.ts";
import { settleArtifactRegister } from "./artifact-settle.ts";
import { initControlPlane } from "./server-control-plane.ts";

const T = 120_000;
const S = APP_SCHEMA;
const ROLE = "saveslot_app";
const TENANT = `tn_${"3".repeat(26)}`;
const AT = "2026-12-12T09:00:00.000Z";
const id = (c: string) => `ar_${c.repeat(16)}`;

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);

async function setup(): Promise<{ s: TenantStore; register: ArtifactRegister }> {
  const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-settle-"));
  roots.push(root);
  const s = await testBackend().open(
    { kind: "pglite", dir: join(root, "tenant") },
    { create: true },
  );
  await s.write((tx) => openAppStorage(tx, { mode: "local", role: ROLE }));
  return { s, register: new FileArtifactRegister(artifactRegisterFile(join(root, "control"))) };
}

/** Stores Artifact `a` at revision `rev`, its revisions with baselines, and one idempotency record. */
const store = (s: TenantStore, a: string, rev = 2, title = `board ${a}`) =>
  s.write((tx) =>
    withAppStorage(tx, ROLE, async (q) => {
      await q.query(
        `INSERT INTO ${S}.artifacts VALUES ($1, 'sl_AAAAAAAAAAAAAAAA', $2, 'u_x', $3, 'u_x', $3, 'ok')`,
        [a, rev, AT],
      );
      for (let r = 1; r <= rev; r++)
        await q.query(
          `INSERT INTO ${S}.artifact_revisions VALUES ($1, $2, $3, '{"b":{"hash":"x","seq":3}}'::jsonb, 'u_x', $4, NULL)`,
          [a, r, JSON.stringify({ spec_version: 1, title: `${title} r${r}` }), AT],
        );
      await q.query(
        `INSERT INTO ${S}.artifact_requests VALUES ('u_x', $1, 'h', $2, $3, $4, $5, NULL)`,
        [`key-${a}`, AT, a, rev, `${rev}.0`],
      );
    }),
  );
/** What storage holds: the Artifacts, the idempotency records' Artifacts, the baselines left. */
const held = (s: TenantStore) =>
  s.read((tx) =>
    withAppStorage(tx, ROLE, async (q) => ({
      artifacts: (
        await q.query<{ id: string }>(`SELECT id FROM ${S}.artifacts ORDER BY id`)
      ).rows.map((r) => r.id),
      requests: (
        await q.query<{ a: string }>(
          `SELECT artifact_id AS a FROM ${S}.artifact_requests ORDER BY 1`,
        )
      ).rows.map((r) => r.a),
      revisions: Number(
        (await q.query<{ n: string }>(`SELECT count(*) AS n FROM ${S}.artifact_revisions`)).rows[0]
          ?.n,
      ),
      baselines: Number(
        (
          await q.query<{ n: string }>(
            `SELECT count(*) AS n FROM ${S}.artifact_revisions WHERE baselines IS NOT NULL`,
          )
        ).rows[0]?.n,
      ),
    })),
  );

describe("settling the Artifact deletion register", () => {
  it(
    "the same restore count: reconciliation, each of the four cases",
    async () => {
      const { s, register } = await setup();
      try {
        // intent × absent (committed), intent × present (not committed), deleted × present (the
        // database replaced unnoticed), deleted × absent (nothing to do); and one not in the register.
        await store(s, id("B"));
        await store(s, id("C"));
        await store(s, id("E"));
        await register.put(TENANT, { artifact: id("A"), at: AT, attempt: "a1", state: "intent" });
        await register.put(TENANT, { artifact: id("B"), at: AT, attempt: "a1", state: "intent" });
        await register.put(TENANT, { artifact: id("C"), at: AT, attempt: "a1", state: "deleted" });
        await register.put(TENANT, { artifact: id("D"), at: AT, attempt: "a1", state: "deleted" });
        const r = await settleArtifactRegister({
          store: s,
          register,
          tenant: TENANT,
          restoreCount: 0,
          role: ROLE,
        });
        expect(r).toEqual({ kind: "reconciled", deletedAgain: [id("C")] });
        expect(await register.read(TENANT)).toEqual({
          redeletedUpTo: 0,
          entries: [
            { artifact: id("A"), at: AT, attempt: "a1", state: "deleted" },
            { artifact: id("C"), at: AT, attempt: "a1", state: "deleted" },
            { artifact: id("D"), at: AT, attempt: "a1", state: "deleted" },
          ],
        });
        expect(await held(s)).toEqual({
          artifacts: [id("B"), id("E")],
          requests: [id("B"), id("E")],
          revisions: 4,
          baselines: 4,
        });
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "a restore in between: re-deletion by the register, intent too, records of an absent one too, the baselines cleared, the count raised",
    async () => {
      const { s, register } = await setup();
      try {
        // Deleted after the backup (A deleted, B intent); C kept; a record of D, deleted before
        // the backup, still in it.
        for (const c of ["A", "B", "C"]) await store(s, id(c));
        await s.write((tx) =>
          withAppStorage(tx, ROLE, (q) =>
            q.query(
              `INSERT INTO ${S}.artifact_requests VALUES ('u_x', 'old', 'h', $1, $2, 1, '1.0', 1)`,
              [AT, id("D")],
            ),
          ),
        );
        await register.put(TENANT, { artifact: id("A"), at: AT, attempt: "a1", state: "deleted" });
        await register.put(TENANT, { artifact: id("B"), at: AT, attempt: "a1", state: "intent" });
        await register.put(TENANT, { artifact: id("D"), at: AT, attempt: "a1", state: "deleted" });
        const r = await settleArtifactRegister({
          store: s,
          register,
          tenant: TENANT,
          restoreCount: 1,
          role: ROLE,
        });
        expect(r).toEqual({
          kind: "redeleted",
          cameBack: [{ id: id("C"), rev: 2, title: `board ${id("C")} r2` }],
          redeleted: 2,
        });
        expect(await held(s)).toEqual({
          artifacts: [id("C")],
          requests: [id("C")],
          revisions: 2,
          baselines: 0,
        });
        expect(await register.read(TENANT)).toEqual({
          redeletedUpTo: 1,
          entries: [
            { artifact: id("A"), at: AT, attempt: "a1", state: "deleted" },
            { artifact: id("B"), at: AT, attempt: "a1", state: "deleted" },
            { artifact: id("D"), at: AT, attempt: "a1", state: "deleted" },
          ],
        });
        // The next opening, the count now the same: reconciliation, nothing to do.
        expect(
          await settleArtifactRegister({
            store: s,
            register,
            tenant: TENANT,
            restoreCount: 1,
            role: ROLE,
          }),
        ).toEqual({ kind: "reconciled", deletedAgain: [] });
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "a stop before the count was raised: the next opening does it all again, to the same end",
    async () => {
      const { s, register } = await setup();
      try {
        for (const c of ["A", "C"]) await store(s, id(c));
        await register.put(TENANT, { artifact: id("A"), at: AT, attempt: "a1", state: "deleted" });
        // The register's write of the count fails once: the deletions are committed, the count is not.
        const failing: ArtifactRegister = {
          ...register,
          read: (t) => register.read(t),
          put: (t, e) => register.put(t, e),
          remove: (t, a) => register.remove(t, a),
          correct: (t, w, to) => register.correct(t, w, to),
          setRedeletedUpTo: async () => {
            throw new Error("the disk is gone");
          },
        };
        await expect(
          settleArtifactRegister({
            store: s,
            register: failing,
            tenant: TENANT,
            restoreCount: 1,
            role: ROLE,
          }),
        ).rejects.toThrow("the disk is gone");
        expect((await register.read(TENANT)).redeletedUpTo).toBe(0);
        const again = await settleArtifactRegister({
          store: s,
          register,
          tenant: TENANT,
          restoreCount: 1,
          role: ROLE,
        });
        expect(again).toEqual({
          kind: "redeleted",
          cameBack: [{ id: id("C"), rev: 2, title: `board ${id("C")} r2` }],
          // A, deleted by the stopped run, still counted: from what that run noted.
          redeleted: 1,
        });
        expect((await register.read(TENANT)).redeletedUpTo).toBe(1);
        expect((await held(s)).artifacts).toEqual([id("C")]);
      } finally {
        await s.close();
      }
    },
    T,
  );

  for (const kind of ["file", "control database"] as const) {
    it(
      `a deletion retried while reconciliation judges the first attempt's intent: the retry's entry kept (${kind})`,
      async () => {
        const { s, register: file } = await setup();
        const register =
          kind === "file"
            ? file
            : (
                await initControlPlane(
                  await testBackend().open(
                    { kind: "pglite", dir: join(roots[roots.length - 1] as string, "control-db") },
                    { create: true },
                  ),
                )
              ).artifactRegister;
        try {
          // The first attempt's intent, its transaction rolled back: the Artifact still there.
          await store(s, id("A"));
          const first = { artifact: id("A"), at: AT, attempt: "a1", state: "intent" as const };
          await register.put(TENANT, first);
          // Another process retries the deletion and writes its own intent just before
          // reconciliation corrects the first one: the worst moment.
          const retry = {
            artifact: id("A"),
            at: "2026-12-12T09:00:01.000Z",
            attempt: "a1",
            state: "intent" as const,
          };
          const racing: ArtifactRegister = {
            read: (t) => register.read(t),
            put: (t, e) => register.put(t, e),
            remove: (t, a) => register.remove(t, a),
            correct: async (t, w, to) => {
              await register.put(t, retry);
              return register.correct(t, w, to);
            },
            setRedeletedUpTo: (t, n) => register.setRedeletedUpTo(t, n),
          };
          expect(
            await settleArtifactRegister({
              store: s,
              register: racing,
              tenant: TENANT,
              restoreCount: 0,
              role: ROLE,
            }),
          ).toEqual({ kind: "reconciled", deletedAgain: [] });
          // The retry's entry is still there: when its transaction commits, the deletion is
          // registered, and a restore will not bring the Artifact back.
          expect((await register.read(TENANT)).entries).toEqual([retry]);
          // Without the race, the same intent is removed: its deletion does not exist.
          await register.put(TENANT, first);
          await settleArtifactRegister({
            store: s,
            register,
            tenant: TENANT,
            restoreCount: 0,
            role: ROLE,
          });
          expect((await register.read(TENANT)).entries).toEqual([]);
        } finally {
          await s.close();
        }
      },
      T,
    );
  }
});
