// Sharing an Artifact by an invitation, end to end (12-artifacts/06-sharing §1, 02-architecture §9
// «Inviting and confirming»): the invitation and the index in a control database, the share in the
// owner's tenant, both real. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type StorageBackend,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../../test-backend/src/second-connection.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "../app-storage.ts";
import { ContractError } from "../contract-error.ts";
import type { UserId } from "../control-plane.ts";
import { CursorKeys } from "../cursor.ts";
import { InvitationAccess } from "../invitation-access.ts";
import { Invitations } from "../invitations.ts";
import { initLocalAccounts } from "../local-accounts.ts";
import { type HomeLock, initLocalHome } from "../local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "../local-tenant.ts";
import { initControlPlane } from "../server-control-plane.ts";
import type { OpenTenant } from "../tenant-pool.ts";
import { CheckIntervals } from "./interval.ts";
import type { ArtifactCall } from "./reads.ts";
import { artifactAccess } from "./share-access.ts";
import { sharedEvaluate } from "./share-evaluate.ts";
import { SHARES_MAX } from "./share-storage.ts";
import { artifactCreate, artifactUpdate } from "./writes.ts";

type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-12T17:30:00.000Z";
const S = APP_SCHEMA;
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-share-access-"));
const dir = join(root, "control");
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };
const [ANN, BEN] = ["8", "9"].map((c) => `u_${c.repeat(26)}`) as [UserId, UserId];

let db: TenantStore;
let t: LocalTenant;
let keys: CursorKeys;
let invitations: Invitations;
let access: InvitationAccess;
/** Run once in step 2: before it, once it has read its index row, and after the share is written. */
let before: () => Promise<void> = async () => {};
let found: () => Promise<void> = async () => {};
let after: () => Promise<void> = async () => {};

let n = 0;
const call = (params: Record<string, unknown> = {}): ArtifactCall => ({
  tenant: {
    tenant: t.tenant,
    store: t.store,
    anchor: t.anchor,
    connections: {} as never,
    artifacts: { mode: "server", role: DEFAULT_APP_ROLE, intervals: new CheckIntervals() },
  },
  ctx: { ...localUserContext(t, { now: NOW }), task: `task-${++n}` },
  principal: "user",
  cursors: keys,
  params,
});
const spec = (sql = "SELECT item, amount FROM spend ORDER BY item") => ({
  spec_version: 1,
  title: "Spending",
  queries: { rows: { sql } },
  blocks: [{ id: "all", type: "list", query: "rows", column: "item" }],
});
let slot: string;
let artifact: string;
const create = async (): Promise<string> =>
  ((await artifactCreate(call({ slot, spec: spec() }))) as Loose).artifact.id;

const sql = async (text: string, values: readonly unknown[] = []) =>
  (await db.write((tx) => tx.query<Loose>(text, values as never))).rows;
const app = <R>(f: Parameters<typeof withAppStorage<R>>[2]): Promise<R> =>
  t.store.write((tx) => withAppStorage(tx, DEFAULT_APP_ROLE, f));
const index = () =>
  sql("SELECT share, user_id, account_name, viewer FROM artifact_share_index ORDER BY user_id");
const shares = async (of = artifact) =>
  (
    await app((a) =>
      a.query<Loose>(
        `SELECT id, viewer, withdrawn_at IS NOT NULL AS ended FROM ${S}.artifact_shares
           WHERE artifact_id = $1 ORDER BY confirmed_at, id`,
        [of],
      ),
    )
  ).rows as { id: string; viewer: string; ended: boolean }[];
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ContractError) return e.detail["reason"] ?? e.code;
    throw e;
  }
  return "done";
};

const acceptanceOf = async (id: string) =>
  (await access.list(t.tenant, "artifact")).find((x) => x.invitation.id === id)?.acceptance ?? "";
const confirm = async (id: string, acceptance?: string) =>
  access.confirm({ tenant: t.tenant, id, acceptance: acceptance ?? (await acceptanceOf(id)) });
/** An invitation to `of`, accepted by `user`. */
const accepted = async (user = ANN, of = artifact) => {
  const { invitation, token } = await invitations.send({
    tenant: t.tenant,
    by: t.user,
    kind: "artifact",
    given: { artifact: of },
  });
  await invitations.accept(token, user, "A name");
  return invitation.id;
};
/** What `user` sees of the share the index has for them, as a request of theirs finds it. */
const seenBy = async (user: UserId) => {
  const [row] = await sql("SELECT share, viewer FROM artifact_share_index WHERE user_id = $1", [
    user,
  ]);
  if (row === undefined) return "not_found";
  const c = call();
  try {
    const r = (await sharedEvaluate({ ...c, share: row.share, viewer: row.viewer })) as Loose;
    return r.available === false ? "paused" : r.queries.rows.rows;
  } catch (e) {
    if (e instanceof ContractError) return e.code;
    throw e;
  }
};

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  db = await backend.open({ kind: "pglite", dir }, { create: true });
  const cp = await initControlPlane(db);
  await initLocalAccounts(db);
  for (const u of [t.user, ANN, BEN]) {
    await sql(
      "INSERT INTO accounts (id, name, password_hash, state) VALUES ($1, $1, 'x', 'active')",
      [u],
    );
  }
  await sql(
    "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c', 'd', 'active')",
    [t.tenant, t.user],
  );
  const kind = artifactAccess({
    db: {
      read: async (fn) => {
        const r = await db.read(fn);
        const then = found;
        found = async () => {};
        await then();
        return r;
      },
    },
    role: DEFAULT_APP_ROLE,
  });
  const kinds = {
    artifact: {
      ...kind,
      tenant: {
        ...kind.tenant,
        write: async (...o: Parameters<typeof kind.tenant.write>) => {
          const [first, then] = [before, after];
          before = after = async () => {};
          await first();
          await kind.tenant.write(...o);
          await then();
        },
      },
    },
  };
  invitations = new Invitations(db, kinds);
  access = new InvitationAccess({
    db,
    connect: async () =>
      TEST_BACKEND === "postgres"
        ? secondConnection(dir)
        : { write: (fn) => db.write(fn), close: async () => {} },
    control: { tenant: (id) => cp.tenant(id) },
    pool: {
      use: async (tenant, fn) =>
        fn({ tenant, owner: t.user, store: t.store, anchor: t.anchor } as OpenTenant),
    },
    kinds,
    invitations,
  });
}, T);
afterAll(async () => {
  await db?.close();
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  before = found = after = async () => {};
  await sql("DELETE FROM invitations");
  await sql("DELETE FROM artifact_share_index");
  slot = `money_${++n}`;
  await schemaDraft(t.store, call().ctx, {
    document: {
      slot,
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "spend",
          kind: "base",
          description: "one row per purchase",
          time: { type: "none" },
          fields: [
            { name: "item", type: "text", required: true, description: "what" },
            { name: "amount", type: "text", description: "how much" },
          ],
        },
      ],
    },
  } as never);
  await write(t.store, call().ctx, {
    sv: 1,
    evidence: [{ kind: "user_message", text: "lunch" }],
    ops: [{ table: `${slot}.spend`, intent: "insert", set: { item: "lunch", amount: "12" } }],
  } as never);
  artifact = await create();
}, T);

describe("an Artifact shared by an invitation", () => {
  it(
    "confirmed, the account sees it, and nobody before; sent again the same; a second one is refused",
    async () => {
      const id = await accepted();
      const second = await accepted();
      expect(await seenBy(ANN)).toBe("not_found");
      const acceptance = await acceptanceOf(id);
      const c = await confirm(id, acceptance);
      expect(c.resultId).toMatch(/^sh_[0-9A-Z]{16}$/);
      expect(await index()).toEqual([
        {
          share: c.resultId,
          user_id: ANN,
          account_name: "A name",
          viewer: expect.stringMatching(/^vw_[0-9A-Z]{16}$/),
        },
      ]);
      expect(await seenBy(ANN)).toEqual([["lunch"]]);
      expect(await seenBy(BEN)).toBe("not_found");
      expect((await confirm(id, acceptance)).resultId).toBe(c.resultId);
      expect(await shares()).toHaveLength(1);
      expect(await refusal(confirm(second))).toBe("already_has_access");
      // From then on the page does not let them accept another.
      expect(await acceptanceOf(await accepted())).toBe("");
    },
    T,
  );

  it(
    "one viewer ID for an account over the tenant's Artifacts, another for another account",
    async () => {
      await confirm(await accepted());
      await confirm(await accepted(BEN));
      const other = await create();
      await confirm(await accepted(ANN, other));
      const rows = await index();
      const of = (u: UserId) => new Set(rows.filter((r) => r.user_id === u).map((r) => r.viewer));
      expect(rows).toHaveLength(3);
      expect(of(ANN).size).toBe(1);
      expect(of(BEN).size).toBe(1);
      expect([...of(ANN)]).not.toEqual([...of(BEN)]);
    },
    T,
  );

  it(
    "changed between the listing and the confirmation: nothing written on either side",
    async () => {
      const id = await accepted();
      const acceptance = await acceptanceOf(id);
      await artifactUpdate(
        call({ artifact, base_rev: "1.0", spec: spec("SELECT item, amount FROM spend") }),
      );
      expect(await refusal(confirm(id, acceptance))).toBe("changed");
      expect([await index(), await shares()]).toEqual([[], []]);
      await confirm(id);
      expect(await seenBy(ANN)).toEqual([["lunch"]]);
    },
    T,
  );

  it(
    "changed between the two steps: stopped half way with no access; confirmed again as it is now, it is there",
    async () => {
      const id = await accepted();
      before = async () => {
        await artifactUpdate(
          call({ artifact, base_rev: "1.0", spec: spec("SELECT item, amount FROM spend") }),
        );
      };
      expect(await refusal(confirm(id))).toBe("changed");
      expect(await index()).toHaveLength(1);
      expect(await shares()).toEqual([]);
      expect(await seenBy(ANN)).toBe("not_found");
      await confirm(id);
      expect(await seenBy(ANN)).toEqual([["lunch"]]);
    },
    T,
  );

  it(
    "withdrawn when stopped half way: no row, and a share written late is ended",
    async () => {
      const id = await accepted();
      before = async () => {
        await access.withdraw(t.tenant, id);
      };
      expect(await refusal(confirm(id))).toBe("invitation_withdrawn");
      expect(await index()).toEqual([]);
      expect((await shares()).filter((s) => !s.ended)).toEqual([]);
      expect(await seenBy(ANN)).toBe("not_found");
    },
    T,
  );

  it(
    "the tenant restored since: the old row does not stop them from accepting again, the new one takes its place, the viewer kept",
    async () => {
      const first = await confirm(await accepted());
      const [old] = await index();
      await app((a) =>
        a.query(`UPDATE ${S}.artifact_shares SET restore_count = -1 WHERE id = $1`, [
          first.resultId,
        ]),
      );
      await sql("UPDATE artifact_share_index SET restore_count = -1");
      expect(await seenBy(ANN)).toBe("not_found");
      const second = await confirm(await accepted());
      expect(await index()).toEqual([{ ...old, share: second.resultId }]);
      expect(second.resultId).not.toBe(first.resultId);
      expect(await seenBy(ANN)).toEqual([["lunch"]]);
    },
    T,
  );

  /** The invitation's time over for two hours, and the scan's round that settles it. */
  const settled = async (id: string) => {
    // Past the hour a confirmation under way is left, not past the days the row is kept.
    const at = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    await sql("UPDATE invitations SET expires_at = $2 WHERE id = $1", [id, at]);
    await access.sweep((e) => {
      throw e;
    });
    expect((await sql("SELECT status FROM invitations WHERE id = $1", [id]))[0]).toEqual({
      status: "withdrawn",
    });
  };

  it.each(["before", "after"])(
    "settled while its step 2 was under way, and another confirmed %s that wrote: the other's stands, one share in force",
    async (when) => {
      const [old, other] = [await accepted(), await accepted()];
      let given = "";
      const another = async () => {
        given = (await confirm(other)).resultId;
      };
      found = async () => {
        await settled(old);
        if (when === "before") await another();
      };
      if (when === "after") {
        after = async () => {
          // Written with no row of its own: it gives nothing, and does not stop the other.
          expect((await shares()).filter((s) => !s.ended)).toHaveLength(1);
          expect(await index()).toEqual([]);
          await another();
        };
      }
      expect(await refusal(confirm(old))).toBe("invitation_withdrawn");
      const stands = async () => {
        expect((await index()).map((r) => r.share)).toEqual([given]);
        expect((await shares()).filter((s) => !s.ended).map((s) => s.id)).toEqual([given]);
        expect(await seenBy(ANN)).toEqual([["lunch"]]);
      };
      await stands();
      // Withdrawing the old one takes its own row, not the other's.
      await access.withdraw(t.tenant, old);
      await stands();
    },
    T,
  );

  it(
    "the control database put back from before the share: shared again, though another Artifact's row is there",
    async () => {
      await confirm(await accepted());
      await confirm(await accepted(ANN, await create()));
      await sql("DELETE FROM artifact_share_index WHERE artifact = $1", [artifact]);
      const again = await confirm(await accepted());
      expect((await shares()).filter((s) => !s.ended).map((s) => s.id)).toEqual([again.resultId]);
      expect(await index()).toHaveLength(2);
    },
    T,
  );

  it(
    "refused at the first step, nothing written: the Artifact gone, a query that does not bind, too many",
    async () => {
      const nothing = async (id: string, why: string) => {
        expect(await refusal(confirm(id))).toBe(why);
        expect(
          (await sql("SELECT status, result_id FROM invitations WHERE id = $1", [id]))[0],
        ).toEqual({
          status: "accepted",
          result_id: null,
        });
      };
      const id = await accepted();
      await app((a) =>
        a.query(
          `INSERT INTO ${S}.artifact_shares
             (id, artifact_id, kind, viewer, confirmed_by, confirmed_at, hash, restore_count)
             SELECT 'sh_' || i, $1, 'account', 'vw_' || i, 'u', $2, 'h', 0
               FROM generate_series(1, ${SHARES_MAX}) i`,
          [artifact, NOW],
        ),
      );
      await nothing(id, "too_many_shares");
      await app((a) =>
        a.query(`DELETE FROM ${S}.artifact_shares WHERE artifact_id = $1`, [artifact]),
      );
      await app((a) =>
        a.query(
          `UPDATE ${S}.artifact_revisions SET spec = replace(spec, 'FROM spend', 'FROM gone') WHERE artifact_id = $1`,
          [artifact],
        ),
      );
      await nothing(id, "share_unavailable");
      const none = await accepted(ANN, `ar_${"0".repeat(16)}`);
      await nothing(none, "artifact");
      expect(await index()).toEqual([]);
    },
    T,
  );
});
