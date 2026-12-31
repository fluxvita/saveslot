// Sharing an Artifact with people by their address, end to end (12-artifacts/06-sharing §1): the
// index in a control database, the share in the owner's tenant, both real. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type LinkedProvider,
  linkedProviders,
  readsList,
  type StorageBackend,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../../test-backend/src/second-connection.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "../app-storage.ts";
import { LINK_PURPOSE, linkRow } from "../artifact-links.ts";
import { artifactRegisterFile, FileArtifactRegister } from "../artifact-register-file.ts";
import { clearShareIndex } from "../artifact-share-index.ts";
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
import { type ControlDb, initControlPlane } from "../server-control-plane.ts";
import { type OpenTenant, type TenantPool, TenantPoolError } from "../tenant-pool.ts";
import { initWebTables } from "../web-sessions.ts";
import { CheckIntervals } from "./interval.ts";
import { ArtifactPublishing } from "./publishing.ts";
import { type ArtifactCall, artifactGet } from "./reads.ts";
import { artifactAccess } from "./share-access.ts";
import { artifactShareRows, indexedShares, standingOf } from "./share-index.ts";
import { SharedOpening } from "./share-open.ts";
import { acceptanceOfArtifact, shareableNow } from "./share-owner.ts";
import { claimRow, putRow, rowOfEmail } from "./share-rows.ts";
import { SHARES_MAX } from "./share-storage.ts";
import { SharedWithMe } from "./shared.ts";
import { ArtifactSharing, type ArtifactSharingDeps } from "./sharing.ts";
import { SharingOperations } from "./sharing-operations.ts";
import { artifactCreate, artifactDelete, artifactUpdate } from "./writes.ts";

type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-12T17:30:00.000Z";
const S = APP_SCHEMA;
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-share-access-"));
const dir = join(root, "control");
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };
const [ANN, BEN] = ["8", "9"].map((c) => `u_${c.repeat(26)}`) as [UserId, UserId];
/** Their verified addresses, and the hash of each one's web session: the user ID, as it is. */
const EMAIL: Record<UserId, string> = { [ANN]: "ann@example.com", [BEN]: "ben@example.com" };
const OWNER = "lin@example.com";
const nameOf = (u: UserId) => (u === ANN ? "Ann Lee" : u === BEN ? "Ben Wu" : "Lin");

let db: TenantStore;
let t: LocalTenant;
let keys: CursorKeys;
let access: InvitationAccess;
let owner: ArtifactSharingDeps;
let sharing: ArtifactSharing;
let mine: SharedWithMe;
let opening: SharedOpening;
/** Refuses the next use of the tenant, when set. */
let closed: TenantPoolError | undefined;
/** Run before, and after, the use of the tenant of this number, the next one being 1. */
let uses = 0;
let at: Record<number, () => Promise<unknown>> = {};
let past: Record<number, () => Promise<unknown>> = {};
/** Run once after the next read of the control database made while the tenant is in use. */
let asked: (() => Promise<unknown>) | undefined;
let inUse = false;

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
  sql(
    "SELECT share, email, user_id, account_name, viewer FROM artifact_share_index ORDER BY email",
  );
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
/** What reading the control database for the account it is shared with fails with, when set. */
let unread: Error | undefined;
const warned: Record<string, string>[] = [];
/** What the limits of a share are counted by, in milliseconds. */
let clock = 0;
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ContractError) return e.detail["reason"] ?? e.code;
    throw e;
  }
  return "done";
};

/** What the owner gives back to add someone, of the Artifact as it is now. */
const acceptance = async (of = artifact) =>
  acceptanceOfArtifact(of, (await shareableNow(call(), of)).hash);
const add = async (email: string, of = artifact, accepts?: string) =>
  sharing.add(t.tenant, {
    artifact: of,
    email,
    acceptance: accepts ?? (await acceptance(of)),
    sharer: OWNER,
  });
const open = async (user: UserId, of = artifact) => {
  const link = await db.read((tx) => linkRow(tx, { tenant: t.tenant, artifact: of }));
  return opening.open({ linkHash: link?.tokenHash }, user);
};
/** Added by their address and opened by them: the share's ID. */
const opened = async (user = ANN, of = artifact): Promise<string> => {
  const { share } = await add(EMAIL[user] as string, of);
  expect(await open(user, of)).toMatchObject({ is: "shared", share });
  return share;
};
const see = (share: string, user = ANN) => mine.evaluate(user, { share });
/** What `user` sees of the share the index has for them, as a request of theirs finds it. */
const seenBy = async (user: UserId) => {
  const [row] = await sql(
    "SELECT share FROM artifact_share_index WHERE user_id = $1 AND artifact = $2",
    [user, artifact],
  );
  if (row === undefined) return "not_found";
  clock += 10_000;
  try {
    const r = (await see(row.share, user)) as Loose;
    return r.available === false ? "paused" : r.queries.rows.rows;
  } catch (e) {
    if (e instanceof ContractError) return e.code;
    throw e;
  }
};
const list = async () => sharing.list(t.tenant, artifact, await sharing.offer(t.tenant, artifact));
const change = (from: string, to: string) =>
  app((a) =>
    a.query(
      `UPDATE ${S}.artifact_revisions SET spec = replace(spec, $2, $3) WHERE artifact_id = $1`,
      [artifact, from, to],
    ),
  );
const NOBODY = `ar_${"0".repeat(16)}`;
const inForce = async () => (await shares()).filter((x) => !x.ended).map((x) => x.id);
/** As a restore of the tenant leaves what was shared before it. */
const restored = async () => {
  await app((a) => a.query(`UPDATE ${S}.artifact_shares SET restore_count = -1`));
  await sql("UPDATE artifact_share_index SET restore_count = -1");
};
const LONG_AGO = "2026-01-01T00:00:00.000Z";
const age = (share: string) =>
  sql("UPDATE artifact_share_index SET created_at = $2 WHERE share = $1", [share, LONG_AGO]);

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
  await initWebTables(db);
  for (const u of [t.user, ANN, BEN])
    await sql(
      `INSERT INTO web_sessions (token_hash, user_id, login, name, code_hash, established_at,
         expires_at, email) VALUES ($1, $1, $1, $2, $1, $3, '2999-01-01T00:00:00.000Z', $4)`,
      // Just now by the control database's clock, which judges how old an address is.
      [u, nameOf(u), new Date().toISOString(), EMAIL[u] ?? OWNER],
    );
  const kinds = { artifact: artifactAccess({ role: DEFAULT_APP_ROLE }) };
  const invitations = new Invitations(db, kinds);
  const pool: Pick<TenantPool, "use"> = {
    use: async (tenant, fn) => {
      if (closed !== undefined) throw closed;
      const k = ++uses;
      const run = async (from: typeof at) => {
        const then = from[k];
        delete from[k];
        await then?.();
      };
      await run(at);
      inUse = true;
      const r = await fn({
        tenant,
        owner: t.user,
        store: t.store,
        anchor: t.anchor,
      } as OpenTenant).finally(() => {
        inUse = false;
      });
      await run(past);
      return r;
    },
  };
  access = new InvitationAccess({
    db,
    connect: async () => ({ write: (fn) => db.write(fn), close: async () => {} }),
    control: { tenant: (id) => cp.tenant(id) },
    pool,
    kinds,
    invitations,
  });
  const watched: ControlDb = {
    write: (fn) => db.write(fn),
    read: async (fn) => {
      const r = await db.read(fn);
      if (inUse && asked !== undefined) {
        const then = asked;
        asked = undefined;
        await then();
      }
      return r;
    },
  };
  owner = { db: watched, pool, keys, access, role: DEFAULT_APP_ROLE, byEmail: true };
  sharing = new ArtifactSharing(owner);
  opening = new SharedOpening({ db, pool, role: DEFAULT_APP_ROLE, byEmail: true });
  mine = new SharedWithMe({
    db: { read: (fn) => (unread === undefined ? db.read(fn) : Promise.reject(unread)) },
    pool,
    cursors: keys,
    role: DEFAULT_APP_ROLE,
    warn: (event, fields) => warned.push({ event, ...fields }),
    monotonic: () => clock,
  });
}, T);
afterAll(async () => {
  await db?.close();
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  uses = 0;
  at = {};
  past = {};
  asked = undefined;
  closed = undefined;
  await sql("UPDATE accounts SET state = 'active'");
  await sql("UPDATE tenants SET state = 'active'");
  await sql("DELETE FROM invitations");
  await sql("DELETE FROM artifact_share_index");
  await sql("DELETE FROM artifact_links");
  await app((a) => a.query(`DELETE FROM ${S}.artifact_shares`));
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

describe("an Artifact shared with people by their address", () => {
  describe("adding", () => {
    it(
      "not opened yet, then theirs: the same answer again changes nothing; removed, nothing is left",
      async () => {
        const share = await add("Ann@Example.com");
        expect(share).toEqual({
          share: expect.stringMatching(/^sh_[0-9A-Z]{16}$/),
          state: "not_opened",
          email: "ann@example.com",
          added_at: expect.any(String),
        });
        expect(await seenBy(ANN)).toBe("not_found");
        expect(await open(ANN)).toMatchObject({ is: "shared", share: share.share });
        const theirs = { ...share, state: "active", account: nameOf(ANN) };
        const gives = { columns: { rows: ["item"] }, params: [] };
        // The command line of 0.7.0 reads how many invitations there are.
        expect(await list()).toEqual({ shares: [theirs], invitations: [], can_add: true, gives });
        expect(await seenBy(ANN)).toEqual([["lunch"]]);
        expect(await add("ann@example.com")).toEqual(theirs);
        expect(await shares()).toHaveLength(1);

        expect(await sharing.unshare(t.tenant, artifact, share.share)).toBe(false);
        expect(await seenBy(ANN)).toBe("not_found");
        expect(await open(ANN)).toEqual({ is: "none", noEmail: false });
        expect(await index()).toEqual([]);
        expect(await inForce()).toEqual([]);
        // Again: the same.
        await sharing.unshare(t.tenant, artifact, share.share);
      },
      T,
    );

    it(
      "claimed and paused, added again: as it is; never claimed: a new share, the old one ended",
      async () => {
        const theirs = await opened();
        const first = await add("ben@example.com");
        const again = await add("ben@example.com");
        expect(again.share).not.toBe(first.share);
        expect(await inForce()).toEqual([theirs, again.share]);
        await change("SELECT item, amount", "SELECT item, amount, 1 AS one");
        expect(await add("ann@example.com")).toMatchObject({ share: theirs, state: "paused" });
        expect(await index()).toHaveLength(2);
      },
      T,
    );

    it(
      "one viewer ID for an address over the tenant's Artifacts, kept when it is added again",
      async () => {
        await add("ann@example.com");
        await add("ann@example.com");
        await add("ben@example.com");
        await add("ann@example.com", await create());
        const rows = await index();
        const of = (e: string) => new Set(rows.filter((r) => r.email === e).map((r) => r.viewer));
        expect(rows).toHaveLength(3);
        expect([of("ann@example.com").size, of("ben@example.com").size]).toEqual([1, 1]);
        expect([...of("ann@example.com")]).not.toEqual([...of("ben@example.com")]);
      },
      T,
    );

    it(
      "refused, nothing written: no address, the owner's own, nothing verified here, changed since, no such Artifact",
      async () => {
        const accepts = await acceptance();
        expect(await refusal(add("ann"))).toBe("malformed");
        expect(await refusal(add("LIN@example.com"))).toBe("own_email");
        const off = new ArtifactSharing({ ...owner, byEmail: false });
        const given = { artifact, email: "ann@example.com", acceptance: accepts };
        expect(await refusal(off.add(t.tenant, given))).toBe("no_verified_email");
        expect(
          (await off.list(t.tenant, artifact, await off.offer(t.tenant, artifact))).can_add,
        ).toBe(false);
        expect(await refusal(add("ann@example.com", NOBODY, accepts))).toBe("artifact");
        // Another Artifact's, of the same content.
        expect(await refusal(add("ann@example.com", await create(), accepts))).toBe("changed");
        await change("SELECT item, amount", "SELECT item, amount, 1 AS one");
        expect(await refusal(add("ann@example.com", artifact, accepts))).toBe("changed");
        await change("FROM spend", "FROM gone");
        expect(await refusal(add("ann@example.com", artifact, accepts))).toBe("share_unavailable");
        expect(await index()).toEqual([]);
        expect(await inForce()).toEqual([]);
        expect(await sql("SELECT 1 FROM artifact_links")).toEqual([]);
      },
      T,
    );

    it(
      `more than ${SHARES_MAX} that have not expired: refused; one of them added again is no more`,
      async () => {
        const accepts = await acceptance();
        const all: string[] = [];
        for (let i = 0; i < SHARES_MAX; i++)
          all.push((await add(`p${i}@example.com`, artifact, accepts)).share);
        expect(await refusal(add("ann@example.com"))).toBe("too_many_shares");
        const again = (await add("p0@example.com")).share;
        // An expired one takes no place, though its share still is in force in the tenant.
        await age(again);
        await add("ann@example.com");
        expect(await refusal(add("p0@example.com"))).toBe("too_many_shares");
        await sharing.unshare(t.tenant, artifact, all[1] as string);
        await add("p0@example.com");
        // Nor does one a restore made void.
        expect(await refusal(add("one@example.com"))).toBe("too_many_shares");
        await sql("UPDATE artifact_share_index SET restore_count = -1 WHERE share = $1", [all[2]]);
        await add("one@example.com");
      },
      T,
    );

    it(
      "the tenant being deleted since: refused, and no row is left behind it",
      async () => {
        past = { [uses + 1]: () => sql("UPDATE tenants SET state = 'deleting'") };
        expect(await refusal(add("ann@example.com"))).toBe("artifact");
        expect(await index()).toEqual([]);
      },
      T,
    );

    it(
      "the control database silent while the Artifact is locked: given up as busy, nothing shared; then it is added",
      async () => {
        const accepts = await acceptance();
        asked = () => new Promise(() => {});
        const hasty = new ArtifactSharing({ ...owner, controlWaitMs: 50 });
        const o = { artifact, email: "ann@example.com", acceptance: accepts };
        expect(await refusal(hasty.add(t.tenant, o))).toBe("busy");
        expect(asked).toBeUndefined();
        expect(await inForce()).toEqual([]);
        const { share } = await add("ann@example.com");
        expect(await inForce()).toEqual([share]);
      },
      T,
    );

    // The one lock of a tenant's shares: an adding counts what another process has just added.
    it.runIf(TEST_BACKEND === "postgres")(
      `two processes adding the last of ${SHARES_MAX}: one waits for the other, and is refused`,
      async () => {
        const accepts = await acceptance();
        for (let i = 1; i < SHARES_MAX; i++) await add(`p${i}@example.com`, artifact, accepts);
        const other = await secondConnection(dir);
        const [reached, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
        try {
          const theirs = other.write(async (tx) => {
            const of = { tenant: t.tenant, artifact, email: "ben@example.com" };
            await putRow(tx, keys.derive(LINK_PURPOSE), { ...of, was: undefined });
            reached.resolve();
            await go.promise;
          });
          await reached.promise;
          const own = refusal(add("ann@example.com", artifact, accepts));
          const early = await Promise.race([own, new Promise((r) => setTimeout(r, 500, "waits"))]);
          go.resolve();
          await theirs;
          expect([early, await own]).toEqual(["waits", "too_many_shares"]);
          expect(await index()).toHaveLength(SHARES_MAX);
        } finally {
          go.resolve();
          await other.close();
        }
      },
      T,
    );

    describe("the same address added twice at once, or taken off meanwhile", () => {
      // Of an adding, the first use of the tenant checks what is shared, the second writes.
      const one = async (o: Parameters<typeof add>[1] = artifact) => {
        const rows = await index();
        const left = await inForce();
        expect(rows.map((r) => r.share)).toEqual(left);
        expect(left).toHaveLength(1);
        expect(await open(ANN, o)).toMatchObject({ is: "shared", share: left[0] });
        expect(await seenBy(ANN)).toEqual([["lunch"]]);
        return left[0];
      };

      it(
        "the other done before this one writes: theirs is kept and answered",
        async () => {
          const accepts = await acceptance();
          let other = "";
          at = {
            [uses + 2]: async () => {
              other = (await add("ann@example.com", artifact, accepts)).share;
            },
          };
          expect((await add("ann@example.com", artifact, accepts)).share).toBe(other);
          expect(await one()).toBe(other);
        },
        T,
      );

      it(
        "the other done and opened before this one judges the row: as it is, the claim kept",
        async () => {
          const accepts = await acceptance();
          let other = "";
          // After this one has read that there is no row, before it writes one.
          at = {
            [uses + 1]: async () => {
              other = (await add("ann@example.com", artifact, accepts)).share;
              await open(ANN);
            },
          };
          expect(await add("ann@example.com", artifact, accepts)).toMatchObject({
            share: other,
            state: "active",
          });
          expect(await one()).toBe(other);
        },
        T,
      );

      it(
        "the row replaced once this one has seen it, with the lock held: what this one writes is ended",
        async () => {
          const accepts = await acceptance();
          const first = (await add("ann@example.com", artifact, accepts)).share;
          let other: string | undefined;
          asked = async () => {
            const of = { tenant: t.tenant, artifact, email: "ann@example.com" };
            const was = await db.read((tx) => rowOfEmail(tx, of));
            expect(was?.share).not.toBe(first);
            other = (await db.write((tx) => putRow(tx, keys.derive(LINK_PURPOSE), { ...of, was })))
              ?.share;
          };
          // The other one is between its two steps: its success is not this one's to tell.
          expect(await refusal(add("ann@example.com", artifact, accepts))).toBe("busy");
          expect(other).toBeDefined();
          expect(await inForce()).toEqual([]);
          expect(await seenBy(ANN)).toBe("not_found");
        },
        T,
      );

      it.each(["before", "after"] as const)(
        "taken off %s its share is written: said so, and no access is left",
        async (when) => {
          const off = async () => {
            const [row] = await index();
            await sharing.unshare(t.tenant, artifact, row?.share);
          };
          if (when === "before") at = { [uses + 2]: off };
          else past = { [uses + 2]: off };
          expect(await refusal(add("ann@example.com"))).toBe("share");
          expect(await index()).toEqual([]);
          expect(await inForce()).toEqual([]);
          expect(await open(ANN)).toEqual({ is: "none", noEmail: false });
        },
        T,
      );

      it(
        "changed between the two steps: refused, the row deleted, the address's older share ended",
        async () => {
          await add("ann@example.com");
          await opened(BEN);
          const accepts = await acceptance();
          at = {
            [uses + 2]: () => change("SELECT item, amount", "SELECT item, amount, 1 AS one"),
          };
          expect(await refusal(add("ann@example.com", artifact, accepts))).toBe("changed");
          expect((await index()).map((r) => r.email)).toEqual(["ben@example.com"]);
          expect(await inForce()).toEqual((await index()).map((r) => r.share));
        },
        T,
      );

      it(
        "stopped between the two steps: nobody sees anything, and adding once more finishes it",
        async () => {
          at = {
            [uses + 2]: async () => {
              throw new Error("the process stopped");
            },
          };
          await expect(add("ann@example.com")).rejects.toThrow("stopped");
          expect(await index()).toHaveLength(1);
          expect((await list()).shares).toEqual([]);
          await add("ann@example.com");
          await one();
        },
        T,
      );

      it(
        "the tenant restored between the two steps: the share is not one the row can open, and is not kept",
        async () => {
          at = { [uses + 2]: () => sql("UPDATE artifact_share_index SET restore_count = -1") };
          expect(await refusal(add("ann@example.com"))).toBe("busy");
          expect(await inForce()).toEqual([]);
        },
        T,
      );
    });
  });

  describe("opening the link", () => {
    const none = { is: "none", noEmail: false };

    it(
      "the owner's own; a stranger, a wrong link, one taken off: the one answer, which tells of the session alone",
      async () => {
        const share = await opened();
        expect(await open(t.user)).toEqual({ is: "own", artifact });
        expect(await opening.open({ share }, t.user)).toEqual({ is: "own", artifact });
        const wrong = [{ linkHash: "0".repeat(64) }, { linkHash: undefined }, { share: "sh_no" }];
        const others = async () => {
          const link = await db.read((tx) => linkRow(tx, { tenant: t.tenant, artifact }));
          return Promise.all(
            [...wrong, { linkHash: link?.tokenHash }, { share }].map((x) => opening.open(x, BEN)),
          );
        };
        expect(new Set((await others()).map((x) => JSON.stringify(x)))).toEqual(
          new Set([JSON.stringify(none)]),
        );
        await sql("UPDATE web_sessions SET email = NULL WHERE user_id = $1", [BEN]);
        const without = await others();
        await sql("UPDATE web_sessions SET email = $2 WHERE user_id = $1", [BEN, EMAIL[BEN]]);
        expect(new Set(without.map((x) => JSON.stringify(x)))).toEqual(
          new Set([JSON.stringify({ ...none, noEmail: true })]),
        );
        // Signed in too long ago: said of an external login's session, of a real link or not.
        const old = (sid: string | null, ago: number) =>
          sql("UPDATE web_sessions SET login_sid = $2, established_at = $3 WHERE user_id = $1", [
            BEN,
            sid,
            new Date(Date.now() - ago * 3_600_000).toISOString(),
          ]);
        await old("sid-1", 13);
        const late = await others();
        await old(null, 13);
        const local = await others();
        await old(null, 0);
        expect([late, local].map((x) => [...new Set(x.map((y) => JSON.stringify(y)))])).toEqual([
          [JSON.stringify({ ...none, emailExpired: true })],
          [JSON.stringify({ ...none, noEmail: true })],
        ]);
        // No tenant is opened for someone the index has no row of.
        const before = uses;
        await others();
        expect(uses).toBe(before);
      },
      T,
    );

    it(
      "an account whose name is an address: the owner is told it masked",
      async () => {
        await sql("UPDATE web_sessions SET name = 'Ann.Lee@other.example' WHERE user_id = $1", [
          ANN,
        ]);
        await opened();
        await sql("UPDATE web_sessions SET name = $2 WHERE user_id = $1", [ANN, nameOf(ANN)]);
        expect((await list()).shares[0]?.account).toBe("An***@other.example");
        // Within a longer name, or of a host without a dot, as well: what touches it is masked with it.
        await sharing.unshare(t.tenant, artifact, (await index())[0]?.share);
        await sql("UPDATE web_sessions SET name = 'Ann <annlee@corp>' WHERE user_id = $1", [ANN]);
        await opened();
        await sql("UPDATE web_sessions SET name = $2 WHERE user_id = $1", [ANN, nameOf(ANN)]);
        expect((await list()).shares[0]?.account).toBe("Ann <a***@corp>");
      },
      T,
    );

    it(
      "an account deleted or disabled as it claims: nothing for it, and the row stays nobody's",
      async () => {
        await add("ann@example.com");
        await sql("UPDATE accounts SET state = 'disabled' WHERE id = $1", [ANN]);
        expect((await open(ANN)).is).toBe("none");
        expect(await index()).toMatchObject([{ user_id: null, account_name: null }]);
      },
      T,
    );

    it(
      "claimed once: by the first of two accounts of the address, and by nobody after; the account counts from then on",
      async () => {
        await sql("UPDATE web_sessions SET email = $2 WHERE user_id = $1", [BEN, EMAIL[ANN]]);
        try {
          const { share } = await add("ann@example.com");
          const got = await Promise.all([open(ANN), open(BEN)]);
          expect(got.map((x) => x.is).toSorted()).toEqual(["none", "shared"]);
          const winner = got[0]?.is === "shared" ? ANN : BEN;
          const [row] = await index();
          expect(row).toMatchObject({ share, user_id: winner });
          // The one that lost, judged on what it read before the other claimed it.
          const claim = { tenant: t.tenant, artifact, share, user: BEN, accountName: "Late" };
          expect(await db.write((tx) => claimRow(tx, claim))).toBe(false);
          // The address goes to someone else: the account keeps it.
          await sql("UPDATE web_sessions SET email = 'new@example.com' WHERE user_id = $1", [
            winner,
          ]);
          expect(await open(winner)).toMatchObject({ is: "shared", share });
          expect(await open(winner === ANN ? BEN : ANN)).toEqual(none);
        } finally {
          for (const u of [ANN, BEN])
            await sql("UPDATE web_sessions SET email = $2 WHERE user_id = $1", [u, EMAIL[u]]);
        }
      },
      T,
    );

    /** `ANN` opens the link; between what it read and its claim, `meanwhile` is done. */
    const openWhile = async (meanwhile: () => Promise<unknown>) => {
      let then: (() => Promise<unknown>) | undefined = meanwhile;
      const slow = new SharedOpening({
        db: {
          read: (fn) => db.read(fn),
          write: async (fn) => {
            const run = then;
            then = undefined;
            await run?.();
            return db.write(fn);
          },
        },
        pool: owner.pool,
        role: DEFAULT_APP_ROLE,
        byEmail: true,
      });
      const link = await db.read((tx) => linkRow(tx, { tenant: t.tenant, artifact }));
      const got = await slow.open({ linkHash: link?.tokenHash }, ANN);
      expect(then).toBeUndefined();
      return got;
    };

    it(
      "in two tabs at once: both are given the one share",
      async () => {
        const { share } = await add("ann@example.com");
        let other: unknown;
        const got = await openWhile(async () => {
          other = await open(ANN);
        });
        expect([got, other]).toMatchObject([
          { is: "shared", share },
          { is: "shared", share },
        ]);
        expect(await index()).toMatchObject([{ share, user_id: ANN }]);
      },
      T,
    );

    it(
      "added again, or taken off, between the reading and the claim: the new share, or nothing",
      async () => {
        const first = (await add("ann@example.com")).share;
        let second = "";
        const got = await openWhile(async () => {
          second = (await add("ann@example.com")).share;
        });
        expect(second).not.toBe(first);
        expect(got).toMatchObject({ is: "shared", share: second });
        expect(await seenBy(ANN)).toEqual([["lunch"]]);
        await sharing.unshare(t.tenant, artifact, second);
        const third = (await add("ann@example.com")).share;
        expect(await openWhile(() => sharing.unshare(t.tenant, artifact, third))).toEqual(none);
        expect(await index()).toEqual([]);
      },
      T,
    );

    it(
      "the claim itself judges what it was read by again: expired, from before a restore, or another of theirs by now",
      async () => {
        const { share } = await add("ann@example.com");
        const claim = (ended?: string) =>
          db.write((tx) =>
            claimRow(tx, {
              tenant: t.tenant,
              artifact,
              share,
              user: ANN,
              accountName: "Ann",
              ...(ended !== undefined ? { ended } : {}),
            }),
          );
        const [row] = await sql("SELECT created_at FROM artifact_share_index");
        await age(share);
        expect(await claim()).toBe(false);
        await sql("UPDATE artifact_share_index SET created_at = $1, restore_count = -1", [
          row.created_at,
        ]);
        expect(await claim()).toBe(false);
        await sql("UPDATE artifact_share_index SET restore_count = 0");
        await sql(
          `INSERT INTO artifact_share_index (share, user_id, account_name, tenant, artifact, viewer,
             restore_count, created_at) VALUES ('sh_theirs', $1, 'Ann', $2, $3, 'vw_theirs', 0, $4)`,
          [ANN, t.tenant, artifact, row.created_at],
        );
        expect(await claim()).toBe(false);
        expect(await index()).toHaveLength(2);
        // That one ended, as the tenant was asked: it makes way.
        expect(await claim("sh_theirs")).toBe(true);
        expect(await index()).toMatchObject([{ share, user_id: ANN }]);
      },
      T,
    );

    it.runIf(TEST_BACKEND === "postgres")(
      "claimed while the owner's whole tenant is deleted: the rows are locked in one order, and neither fails",
      async () => {
        const { share } = await add("ann@example.com");
        await sql("UPDATE artifact_share_index SET share = 'sh_2' WHERE share = $1", [share]);
        await sql(
          `INSERT INTO artifact_share_index (share, user_id, account_name, tenant, artifact, viewer,
             restore_count, created_at) VALUES ('sh_1', $1, 'Ann', $2, $3, 'vw_1', 0, $4)`,
          [ANN, t.tenant, artifact, LONG_AGO],
        );
        const other = await secondConnection(dir);
        const [reached, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
        const lock = "SELECT 1 FROM artifact_share_index WHERE share = $1 FOR UPDATE";
        try {
          // The deletion's locks one by one, in its order, as if it had been held up between them.
          const deletion = other.write(async (tx) => {
            await tx.query(lock, ["sh_1"]);
            reached.resolve();
            await go.promise;
            await tx.query(lock, ["sh_2"]);
            await clearShareIndex(tx, { user: t.user, tenant: t.tenant });
          });
          await reached.promise;
          const claimed = db.write((tx) =>
            claimRow(tx, {
              tenant: t.tenant,
              artifact,
              share: "sh_2",
              user: ANN,
              accountName: "Ann",
              ended: "sh_1",
            }),
          );
          const early = await Promise.race([
            claimed,
            new Promise((r) => setTimeout(r, 500, "waits")),
          ]);
          go.resolve();
          expect([early, ...(await Promise.all([deletion, claimed]))]).toEqual([
            "waits",
            undefined,
            false,
          ]);
          expect(await index()).toEqual([]);
        } finally {
          go.resolve();
          await other.close();
        }
      },
      T,
    );

    it(
      "not opened for 30 days: expired, for its owner to add again; one claimed does not expire",
      async () => {
        const theirs = await opened(BEN);
        await age(theirs);
        const { share } = await add("ann@example.com");
        await age(share);
        expect((await list()).shares).toMatchObject([
          { share: expect.any(String), added_at: LONG_AGO },
          { share: expect.any(String), added_at: LONG_AGO },
        ]);
        expect(new Map((await list()).shares.map((x) => [x.share, x.state]))).toEqual(
          new Map([
            [theirs, "active"],
            [share, "expired"],
          ]),
        );
        expect(await open(ANN)).toEqual(none);
        expect(await open(BEN)).toMatchObject({ share: theirs });
        // The cleanup leaves it for its owner.
        await artifactShareRows(db).tidy(t.tenant, t.store, DEFAULT_APP_ROLE);
        expect(await index()).toHaveLength(2);
        const again = await add("ann@example.com");
        expect(again.share).not.toBe(share);
        expect(await open(ANN)).toMatchObject({ is: "shared", share: again.share });
      },
      T,
    );

    it(
      "void by a restore: opened by nobody, and added again it is theirs, the old row gone",
      async () => {
        const old = await opened();
        // One from before addresses were added, of the same account.
        await sql("UPDATE artifact_share_index SET email = NULL");
        await restored();
        expect(await open(ANN)).toEqual(none);
        expect((await list()).shares).toMatchObject([{ share: old, state: "restored" }]);
        const { share } = await add("ann@example.com");
        expect(await index()).toHaveLength(2);
        expect(await open(ANN)).toMatchObject({ is: "shared", share });
        expect((await index()).map((r) => r.share)).toEqual([share]);
        expect(await seenBy(ANN)).toEqual([["lunch"]]);
      },
      T,
    );

    it(
      "a row claimed and another of their address: the first while its share is in force, else the second",
      async () => {
        const first = await opened();
        await sql("UPDATE artifact_share_index SET email = 'old@example.com'");
        const second = (await add("ann@example.com")).share;
        expect(await open(ANN)).toMatchObject({ share: first });
        expect(await index()).toHaveLength(2);
        // Its removal stopped half way: ended in the tenant, its row still there.
        await app((a) =>
          a.query(`UPDATE ${S}.artifact_shares SET withdrawn_at = $2 WHERE id = $1`, [first, NOW]),
        );
        expect(await open(ANN)).toMatchObject({ is: "shared", share: second });
        expect((await index()).map((r) => r.share)).toEqual([second]);
      },
      T,
    );

    it(
      "the owner disabled or their tenant being deleted: nothing for anyone; a deployment that trusts no address: nothing new",
      async () => {
        const share = await opened();
        await add("ben@example.com");
        const off = new SharedOpening({
          db,
          pool: owner.pool,
          role: DEFAULT_APP_ROLE,
          byEmail: false,
        });
        expect(await off.open({ share }, BEN)).toEqual({ ...none, noEmail: true });
        expect(await off.open({ share }, ANN)).toMatchObject({ is: "shared", share });
        const still = () => opening.stillOpen({ share, user: ANN, session: ANN });
        expect(await still()).toMatchObject({ share, tenant: t.tenant, artifact });
        for (const [table, id] of [
          ["accounts", t.user],
          ["tenants", t.tenant],
        ]) {
          await sql(
            `UPDATE ${table} SET state = '${table === "tenants" ? "deleting" : "disabled"}' WHERE id = $1`,
            [id],
          );
          for (const u of [ANN, BEN, t.user]) expect(await open(u)).toEqual(none);
          expect(await still()).toBeUndefined();
          await sql(`UPDATE ${table} SET state = 'active' WHERE id = $1`, [id]);
        }
      },
      T,
    );

    it(
      "still open: to the account that claimed it, in its own session, while both last; from before addresses too",
      async () => {
        const share = await opened();
        await sql("UPDATE artifact_share_index SET email = NULL, created_at = $1", [LONG_AGO]);
        const still = (o: { user?: UserId; session?: string; share?: string } = {}) =>
          opening.stillOpen({ share, user: ANN, session: ANN, ...o });
        const [row] = await index();
        expect(await still()).toEqual({
          share,
          tenant: t.tenant,
          artifact,
          viewer: row?.viewer,
        });
        expect(await still({ session: BEN })).toBeUndefined();
        expect(await still({ user: BEN, session: BEN })).toBeUndefined();
        expect(await still({ session: "gone" })).toBeUndefined();
        expect(await still({ share: "sh_no" })).toBeUndefined();
        await sql("UPDATE accounts SET state = 'disabled' WHERE id = $1", [ANN]);
        expect(await still()).toBeUndefined();
        await sql("UPDATE accounts SET state = 'active' WHERE id = $1", [ANN]);
        await sql("UPDATE web_sessions SET expires_at = $2 WHERE user_id = $1", [ANN, LONG_AGO]);
        expect(await still()).toBeUndefined();
        await sql(
          "UPDATE web_sessions SET expires_at = '2999-01-01T00:00:00.000Z' WHERE user_id = $1",
          [ANN],
        );
        await sharing.unshare(t.tenant, artifact, share);
        expect(await still()).toBeUndefined();
      },
      T,
    );
  });

  describe("as its owner lists it", () => {
    const operations = (byEmail = true) =>
      new SharingOperations({
        sharing,
        shared: mine,
        publishing: new ArtifactPublishing({
          db,
          pool: owner.pool,
          keys,
          role: DEFAULT_APP_ROLE,
          address: (token) => `https://view.example/s#${token}`,
        }),
        byEmail,
      });
    const ask = (o: SharingOperations, operation: "artifact.shares" | "artifact.share", p = {}) =>
      o.run({
        operation,
        user: t.user,
        tenant: t.tenant,
        call: { ctx: call().ctx, params: { id: artifact, ...p } } as never,
        web: { session: "ab12", email: OWNER },
        warn: () => {},
      }) as Promise<Loose>;

    it(
      "changed while the answer is put together: what it says is given, and what its acceptance covers, are one",
      async () => {
        const before = await ask(operations(), "artifact.shares");
        const more = () => change("SELECT item, amount", "SELECT item, amount, item AS secret");
        for (const use of [2, 3]) {
          at = { [uses + use]: more };
          const got = await ask(operations(), "artifact.shares");
          expect([got.gives, got.acceptance]).toEqual([before.gives, before.acceptance]);
          const adding = { email: "ann@example.com", acceptance: got.acceptance };
          expect(await refusal(ask(operations(), "artifact.share", adding))).toBe("changed");
          await change("SELECT item, amount, item AS secret", "SELECT item, amount");
        }
        expect(await inForce()).toEqual([]);
      },
      T,
    );

    it(
      "the name shown for the sharer: of a deployment that trusts addresses, whatever the session's row holds",
      async () => {
        expect(await ask(operations(), "artifact.shares")).toMatchObject({
          shown_as: "li***@example.com",
        });
        expect(await ask(operations(false), "artifact.shares")).not.toHaveProperty("shown_as");
      },
      T,
    );

    it(
      "signed in too long ago for its address: said in place of the name, nobody added; one paused is resumed all the same",
      async () => {
        const run = (operation: "artifact.shares" | "artifact.share", p = {}, byEmail = true) =>
          operations(byEmail).run({
            operation,
            user: t.user,
            tenant: t.tenant,
            call: { ctx: call().ctx, params: { id: artifact, ...p } } as never,
            web: { session: "ab12", emailExpired: true },
            warn: () => {},
          }) as Promise<Loose>;
        const share = await opened();
        const got = await run("artifact.shares");
        expect(got).toMatchObject({ verified_email_expired: true, can_add: true });
        expect(got).not.toHaveProperty("shown_as");
        const adding = { email: "ben@example.com", acceptance: got.acceptance };
        expect(await refusal(run("artifact.share", adding))).toBe("verified_email_expired");
        expect(await inForce()).toEqual([share]);
        // Where no address is trusted, signing in again would change nothing.
        expect(await run("artifact.shares", {}, false)).not.toHaveProperty(
          "verified_email_expired",
        );
        await change('"column":"item"', '"column":"amount"');
        const [paused] = (await run("artifact.shares")).shares;
        expect(paused.state).toBe("paused");
        const again = await run("artifact.share", { share, acceptance: paused.acceptance });
        expect(again.state).toBe("active");
      },
      T,
    );

    it(
      "what it gives and each acceptance are of one moment: changed while the list is made, neither passes for the new",
      async () => {
        const share = await opened();
        await change('"column":"item"', '"column":"amount"');
        // After the first use, in which it is worked out.
        past = { [uses + 1]: () => change("FROM spend", "FROM spend WHERE item <> 'x'") };
        const old = await list();
        expect(old.gives?.columns).toEqual({ rows: ["amount"] });
        const [of] = old.shares;
        expect(of?.changes?.queries).toEqual([]);
        const now = await list();
        const is = now.shares[0]?.acceptance;
        expect(of?.acceptance).toBeDefined();
        expect(of?.acceptance).not.toBe(is);
        const go = (accepts = "") =>
          sharing.resume(t.tenant, { artifact, share, acceptance: accepts });
        expect(await refusal(go(of?.acceptance))).toBe("changed");
        expect((await go(is)).state).toBe("active");
      },
      T,
    );

    it(
      "a new revision while it is worked out: worked out again from it; another one again, busy",
      async () => {
        let changes = 0;
        const update = async () => {
          const got = (await artifactGet(call({ artifact }))) as Loose;
          const next = spec();
          next.blocks[0] = {
            ...(next.blocks[0] as Loose),
            column: changes++ % 2 ? "item" : "amount",
          };
          await artifactUpdate(call({ artifact, base_rev: got.artifact.rev_token, spec: next }));
        };
        /** Changed as the slot is read, once the revision has been: at most `times`. */
        const listing = (times: number) => {
          let reads = 0;
          const read: typeof t.store.read = async (fn) => {
            if (++reads % 2 === 0 && times-- > 0) await update();
            return t.store.read(fn);
          };
          const store = new Proxy(t.store, {
            get: (of, k) => {
              if (k === "read") return read;
              const v = Reflect.get(of, k, of);
              return typeof v === "function" ? v.bind(of) : v;
            },
          });
          const own = new ArtifactSharing({
            ...owner,
            pool: {
              use: (tenant, fn) =>
                fn({ tenant, owner: t.user, store, anchor: t.anchor } as OpenTenant),
            },
          });
          return own.offer(t.tenant, artifact).then((offer) => own.list(t.tenant, artifact, offer));
        };
        expect((await listing(1)).gives?.columns).toEqual({ rows: ["amount"] });
        const e = await listing(100).catch((x: unknown) => x);
        expect(e).toMatchObject({ code: "unavailable", detail: { reason: "busy" } });
      },
      T,
    );

    it(
      "one that reads a linked table: that, and neither what it gives nor an acceptance",
      async () => {
        const text = (name: string) => ({ name, type: "text" as const, description: name });
        const bank: LinkedProvider = {
          ...unsupportedProvider(),
          resolve: async () => ({
            outcome: "resolved",
            resolution: {
              fields: [
                { name: "day", type: "date", description: "the day" },
                text("item"),
                text("amount"),
              ],
              time: { type: "event", field: "day" },
              structure_version: "1",
            },
          }),
        };
        slot = `bank_${++n}`;
        const document = {
          slot,
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "spend",
              kind: "base",
              description: "one row per purchase",
              time: { type: "none" },
              fields: [text("item"), text("amount")],
            },
            {
              name: "payments",
              kind: "linked",
              description: "payments, from the bank",
              link: { provider: "channels", target: "bank/payments" },
            },
          ],
        };
        await schemaDraft(t.store, call().ctx, { document } as never, {
          linked: linkedProviders({ channels: bank }),
        });
        artifact = await create();
        await opened();
        // Of the table of the slot's own first: so what follows is for the linked one.
        const own = await list();
        expect(own).toHaveProperty("gives");
        expect(own.shares[0]).toMatchObject({ state: "active" });
        await change("FROM spend", "FROM payments");
        const r = await list();
        expect(r).toMatchObject({ blocked: "share_linked_table" });
        expect(r).not.toHaveProperty("gives");
        expect(r.shares[0]).toMatchObject({ state: "paused", blocked: "share_linked_table" });
        expect(r.shares[0]).not.toHaveProperty("acceptance");
        expect(await refusal(add(EMAIL[BEN] as string, artifact, ""))).toBe("share_linked_table");
      },
      T,
    );

    it(
      "one added while the list is made has its address all the same",
      async () => {
        const accepts = await acceptance();
        // The second use is the one that reads the shares: the index has been read by then.
        at = { [uses + 2]: () => add("ann@example.com", artifact, accepts) };
        expect((await list()).shares).toEqual([
          expect.objectContaining({ state: "not_opened", email: "ann@example.com" }),
        ]);
      },
      T,
    );

    it(
      "the Artifact in the path decides: another's share is not there, and stays; nor is a public one a person's",
      async () => {
        const share = await opened();
        const other = await create();
        const off = (of: string) => refusal(sharing.unshare(t.tenant, of, share));
        const resume = (of: string) =>
          refusal(sharing.resume(t.tenant, { artifact: of, share, acceptance: "" }));
        expect([await off(other), await resume(other)]).toEqual(["share", "share"]);
        expect(
          (await sharing.list(t.tenant, other, await sharing.offer(t.tenant, other))).shares,
        ).toEqual([]);
        expect(await seenBy(ANN)).toEqual([["lunch"]]);
        // Its row gone too, only the tenant can tell.
        await sql("DELETE FROM artifact_share_index");
        expect(await off(other)).toBe("share");
        expect(await inForce()).toEqual([share]);
        expect(await refusal(sharing.offer(t.tenant, NOBODY))).toBe("artifact");
        await app((a) => a.query(`UPDATE ${S}.artifact_shares SET kind = 'public'`));
        expect((await list()).shares).toEqual([]);
        expect(await off(artifact)).toBe("share");
      },
      T,
    );

    it(
      "paused by a change, and resumed with what the list gave; an older one is refused; its data gone, said so",
      async () => {
        const share = await opened();
        await change("SELECT item, amount", "SELECT item, amount, 1 AS one");
        const [paused] = (await list()).shares;
        expect(paused).toMatchObject({
          share,
          state: "paused",
          email: "ann@example.com",
          changes: { queries: [{ name: "rows" }] },
        });
        expect(await seenBy(ANN)).toBe("paused");
        const resume = (accepts = "") =>
          sharing.resume(t.tenant, { artifact, share, acceptance: accepts });
        await change("1 AS one", "2 AS one");
        expect(await refusal(resume(paused?.acceptance))).toBe("changed");
        // Resuming does not add again.
        expect(await resume((await list()).shares[0]?.acceptance)).toEqual({
          share,
          state: "active",
          email: "ann@example.com",
          account: nameOf(ANN),
          added_at: paused?.added_at,
        });
        expect(await seenBy(ANN)).toEqual([["lunch"]]);
        await change("FROM spend", "FROM gone");
        const [blocked] = (await list()).shares;
        expect(blocked).toMatchObject({ state: "paused", blocked: "share_unavailable" });
        expect(blocked).not.toHaveProperty("acceptance");
      },
      T,
    );

    it(
      "without its index row nobody is named and nothing resumed; void by a restore, both can be taken off",
      async () => {
        const lost = await opened();
        await sql("DELETE FROM artifact_share_index");
        const old = await opened(BEN);
        await app((a) =>
          a.query(`UPDATE ${S}.artifact_shares SET restore_count = -1 WHERE id = $1`, [old]),
        );
        await sql("UPDATE artifact_share_index SET restore_count = -1");
        const listed = (await list()).shares;
        expect(listed).toHaveLength(2);
        expect(listed).toContainEqual({ share: lost, state: "account_unknown" });
        expect(listed).toContainEqual({
          share: old,
          state: "restored",
          email: "ben@example.com",
          account: nameOf(BEN),
          added_at: expect.any(String),
        });
        expect(
          await refusal(sharing.resume(t.tenant, { artifact, share: lost, acceptance: "" })),
        ).toBe("share");
        for (const share of [old, lost]) await sharing.unshare(t.tenant, artifact, share);
        expect((await list()).shares).toEqual([]);
        expect(await inForce()).toEqual([]);
      },
      T,
    );

    it(
      "taken off by the ID of an older list, the person added again since: the share they have now is ended",
      async () => {
        const old = (await add("ann@example.com")).share;
        await opened(BEN);
        const now = (await add("ann@example.com")).share;
        await open(ANN);
        expect(now).not.toBe(old);
        await sharing.unshare(t.tenant, artifact, old);
        expect(await seenBy(ANN)).toBe("not_found");
        expect((await index()).map((r) => r.email)).toEqual(["ben@example.com"]);
        expect(await inForce()).toEqual((await index()).map((r) => r.share));
      },
      T,
    );

    it(
      "taken off while anyone can open the link: said so",
      async () => {
        const [first, second, anyone] = [await opened(), await opened(BEN), "sh_pub"];
        await add("else@example.com");
        await app((a) =>
          a.query(
            `UPDATE ${S}.artifact_shares SET id = $1, kind = 'public', viewer = 'public'
              WHERE id NOT IN ($2, $3)`,
            [anyone, first, second],
          ),
        );
        await sql("UPDATE artifact_links SET public_share = $1, public_restore_count = 0", [
          anyone,
        ]);
        expect(await sharing.unshare(t.tenant, artifact, first)).toBe(true);
        await app((a) =>
          a.query(`UPDATE ${S}.artifact_shares SET withdrawn_at = $2 WHERE id = $1`, [anyone, NOW]),
        );
        expect(await sharing.unshare(t.tenant, artifact, second)).toBe(false);
      },
      T,
    );

    it(
      "the preview is what the other person is given, with nobody added; it leaves no read record",
      async () => {
        const reads = async () =>
          (await readsList(t.store, call().ctx, { limit: 100 })).reads.length;
        const had = await reads();
        const shown = await sharing.preview(t.tenant, { artifact, from: "li***@example.com" });
        expect(await reads()).toBe(had);
        const { share: _s, etag: _e, at: _a, ...theirs } = (await see(await opened())) as Loose;
        const { at: when, ...given } = shown;
        expect(given).toEqual(theirs);
        expect(when).toEqual(expect.any(String));
        const bad = sharing.preview(t.tenant, { artifact, params: { no: "x" } });
        expect(await refusal(bad)).toBe("malformed");
        await change("FROM spend", "FROM gone");
        expect(await refusal(sharing.preview(t.tenant, { artifact }))).toBe("share_unavailable");
        expect(await refusal(sharing.preview(t.tenant, { artifact: NOBODY }))).toBe("artifact");
      },
      T,
    );
  });

  describe("as the account it is shared with sees it", () => {
    const list = async (user = ANN, o: { limit?: unknown; cursor?: unknown } = {}) =>
      mine.list(user, {
        limit: o.limit,
        position: o.cursor === undefined ? undefined : keys.verify(o.cursor, user, NOW),
        now: NOW,
      });

    it(
      "listed and evaluated by its own account only; withdrawn, neither",
      async () => {
        const share = await opened();
        const entry = { share, title: "Spending", added_at: expect.any(String) };
        expect(await list()).toEqual({ shared: [{ ...entry, from: "li***@example.com" }] });
        expect(await list(BEN)).toEqual({ shared: [] });
        const seen = (await see(share)) as Loose;
        expect(seen.queries.rows.rows).toEqual([["lunch"]]);
        expect(seen.from).toBe("li***@example.com");
        // A share from before addresses were added has nobody's name: another etag for that.
        await sql("UPDATE artifact_share_index SET from_name = NULL");
        expect(await list()).toEqual({ shared: [entry] });
        const unnamed = (await see(share)) as Loose;
        expect(unnamed).not.toHaveProperty("from");
        expect(unnamed.etag).not.toBe(seen.etag);
        await sql("UPDATE artifact_share_index SET from_name = 'li***@example.com'");
        expect(await mine.evaluate(ANN, { share, ifNoneMatch: seen.etag })).toEqual({
          not_modified: true,
          etag: seen.etag,
        });
        expect(await refusal(see(share, BEN))).toBe("share");
        expect(await refusal(see("sh_none"))).toBe("share");
        await sharing.unshare(t.tenant, artifact, share);
        expect(await list()).toEqual({ shared: [] });
        expect(await refusal(see(share))).toBe("share");
      },
      T,
    );

    it(
      "paused: no title, and which it is is not said; the tenant not to be opened: said so",
      async () => {
        const share = await opened();
        closed = new TenantPoolError("pool_full", "full");
        expect((await list()).shared).toEqual([
          expect.objectContaining({ share, unavailable: true }),
        ]);
        expect((await list()).shared[0]).not.toHaveProperty("title");
        await expect(see(share)).rejects.toMatchObject({
          code: "unavailable",
          detail: { reason: "busy", retry_after: 1 },
        });
        closed = new TenantPoolError("requests_max", "full");
        await expect(see(share)).rejects.toMatchObject({ code: "rate_limited" });
        closed = undefined;
        await app((a) =>
          a.query(
            `UPDATE ${S}.artifact_revisions SET spec = replace(spec, 'SELECT item, amount', 'SELECT item, 1 AS one, amount') WHERE artifact_id = $1`,
            [artifact],
          ),
        );
        const [paused] = (await list()).shared;
        expect(paused).toMatchObject({ share, available: false });
        expect(paused).not.toHaveProperty("title");
        expect(await see(share)).toEqual({ share, available: false });
      },
      T,
    );

    it(
      "the owner's account disabled, or their tenant being deleted: as withdrawn, and back after",
      async () => {
        const share = await opened();
        const gone = async () => {
          expect(await list()).toEqual({ shared: [] });
          expect(await refusal(see(share))).toBe("share");
        };
        await sql("UPDATE accounts SET state = 'disabled' WHERE id = $1", [t.user]);
        await gone();
        await sql("UPDATE accounts SET state = 'active' WHERE id = $1", [t.user]);
        await sql("UPDATE tenants SET state = 'deleting' WHERE id = $1", [t.tenant]);
        await gone();
        await sql("UPDATE tenants SET state = 'active' WHERE id = $1", [t.tenant]);
        expect((await list()).shared).toHaveLength(1);
      },
      T,
    );

    it(
      "recorded under the owner as made through the share, and not as what the owner read",
      async () => {
        const share = await opened();
        const reads = async () =>
          (await readsList(t.store, call().ctx, { limit: 100 })).reads as unknown as Loose[];
        // `reads.list` writes the reads so far first.
        const lastRead = async () => {
          await reads();
          return (await t.store.read((tx) => tx.query("SELECT * FROM last_read"))).rows;
        };
        const before = await lastRead();
        await see(share);
        const [row] = await index();
        expect((await reads())[0]?.origin).toMatchObject({ artifact, share, viewer: row?.viewer });
        expect(await lastRead()).toEqual(before);
      },
      T,
    );

    it.each(["evaluate", "list"] as const)(
      "the control database not to be read, %s: the one answer for that, and the log says why",
      async (what) => {
        const share = await opened();
        const text = "terminating connection to db-7.internal.example";
        unread = Object.assign(new Error(text), {
          name: "PostgresStoreError",
          code: "connection_lost",
          sqlState: "57P01",
        });
        warned.length = 0;
        const e = await (what === "list" ? list() : see(share)).catch((x: unknown) => x);
        unread = undefined;
        expect(e).toBeInstanceOf(ContractError);
        expect(e).toMatchObject({
          code: "unavailable",
          detail: { reason: "busy", retry_after: 1 },
        });
        expect((e as Error).message).not.toContain("db-7");
        expect(warned).toEqual([
          { event: "shared_index_unread", error: "connection_lost", sql_state: "57P01" },
        ]);
      },
      T,
    );

    it(
      "the control database gone in the middle of it: before the queries or after them, the same answer",
      async () => {
        const share = await opened();
        const read = t.anchor.read;
        try {
          for (const good of [0, 1]) {
            let reads = 0;
            t.anchor.read = (of) =>
              reads++ < good
                ? read.call(t.anchor, of)
                : Promise.reject(Object.assign(new Error("db-7 is gone"), { code: "ECONNRESET" }));
            warned.length = 0;
            const e = await see(share).catch((x: unknown) => x);
            expect(e).toMatchObject({
              code: "unavailable",
              detail: { reason: "busy", retry_after: 1 },
            });
            expect(warned).toEqual([{ event: "shared_index_unread", error: "ECONNRESET" }]);
            // Listed all the same, as one whose tenant cannot be read.
            reads = good;
            const { shared } = (await list()) as Loose;
            expect(shared.find((x: Loose) => x.share === share)).toMatchObject({
              unavailable: true,
            });
          }
        } finally {
          t.anchor.read = read;
        }
        expect((await see(share)) as Loose).toHaveProperty("queries");
      },
      T,
    );

    it(
      "one at a time and 30 a minute for each share, the one answer for either; another share is not held",
      async () => {
        const share = await opened();
        const other = await opened(BEN);
        const limited = { code: "rate_limited", detail: { reason: "busy", retry_after: 1 } };
        const [first, second] = await Promise.allSettled([see(share), see(share)]);
        expect([first?.status, second?.status].toSorted()).toEqual(["fulfilled", "rejected"]);
        const refused = [first, second].find((x) => x?.status === "rejected");
        expect((refused as PromiseRejectedResult).reason).toMatchObject(limited);
        // One that is refused leaves its place, and a stranger's try takes none.
        for (let i = 0; i < 40; i++) expect(await refusal(see(share, BEN))).toBe("share");
        for (let i = 0; i < 29; i++) await see(share);
        await expect(see(share)).rejects.toMatchObject(limited);
        expect((await see(other, BEN)) as Loose).toHaveProperty("queries");
        clock += 2_000;
        await see(share);
        await expect(see(share)).rejects.toMatchObject(limited);
      },
      T,
    );

    it(
      "a page at a time, none twice and none missed; a cursor is its account's",
      async () => {
        const all: string[] = [];
        for (let i = 0; i < 3; i++) all.push(await opened(ANN, await create()));
        const got: string[] = [];
        let cursor: string | undefined;
        do {
          const r = await list(ANN, { limit: 1, ...(cursor === undefined ? {} : { cursor }) });
          got.push(...r.shared.map((x) => x.share));
          if (r.cursor !== undefined)
            expect(await refusal(list(BEN, { cursor: r.cursor }))).not.toBe("done");
          cursor = r.cursor;
        } while (cursor !== undefined);
        expect(got.toSorted()).toEqual(all.toSorted());
        for (const limit of [0, 21, "1"])
          expect(await refusal(list(ANN, { limit }))).not.toBe("done");
      },
      T,
    );
  });

  describe("the index rows against the shares", () => {
    const deps = () => ({ db, role: DEFAULT_APP_ROLE });
    const standing = async () =>
      (await standingOf(deps(), t.store, await indexedShares(db, { tenant: t.tenant }))).map(
        (x) => [x.share, x.standing],
      );
    const tidy = () => artifactShareRows(db).tidy(t.tenant, t.store, DEFAULT_APP_ROLE);
    /** The share ended in the tenant, and its row missed. */
    const ended = (share: string) =>
      app((a) =>
        a.query(`UPDATE ${S}.artifact_shares SET withdrawn_at = $2 WHERE id = $1`, [share, NOW]),
      );

    it(
      "in force stays; not in force goes after an hour, by its own ID only; its Artifact gone, the same",
      async () => {
        const [mine, other] = [await opened(), await opened(BEN)];
        await ended(mine);
        // It may be of an adding between its two steps.
        expect(await standing()).toEqual([
          [mine, "unfinished"],
          [other, "in_force"],
        ]);
        await age(mine);
        await age(other);
        expect(await standing()).toEqual([[other, "in_force"]]);
        expect((await index()).map((r) => r.share)).toEqual([other]);
        await app((a) => a.query(`DELETE FROM ${S}.artifacts WHERE id = $1`, [artifact]));
        await tidy();
        expect(await index()).toEqual([]);
      },
      T,
    );

    it(
      "a share without a row ends once an hour has passed; one with a row stays, a public one is not this one's to end",
      async () => {
        const [lost, kept] = [await opened(), await opened(BEN)];
        await sql("DELETE FROM artifact_share_index WHERE share = $1", [lost]);
        await tidy();
        expect(await inForce()).toEqual([lost, kept]);
        await app((a) => a.query(`UPDATE ${S}.artifact_shares SET confirmed_at = $1`, [LONG_AGO]));
        await tidy();
        expect(await inForce()).toEqual([kept]);
      },
      T,
    );

    it(
      "a row written while the shares without one are looked for: its share does not end",
      async () => {
        const share = await opened();
        const [row] = await sql("SELECT * FROM artifact_share_index");
        await sql("DELETE FROM artifact_share_index");
        await app((a) => a.query(`UPDATE ${S}.artifact_shares SET confirmed_at = $1`, [LONG_AGO]));
        // The clean-up reads five times: the rows, the links, their shares, and then these two.
        let reads = 0;
        const counted = async () => {
          if (++reads === 5)
            await sql(
              `INSERT INTO artifact_share_index (${Object.keys(row).join(", ")})
                 VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`)})`,
              Object.values(row),
            );
        };
        const store = {
          read: async (fn: never) => {
            await counted();
            return t.store.read(fn);
          },
          write: (fn: never) => t.store.write(fn),
        };
        await artifactShareRows({
          read: async (fn) => {
            await counted();
            return db.read(fn);
          },
          write: (fn) => db.write(fn),
        }).tidy(t.tenant, store as never, DEFAULT_APP_ROLE);
        expect(reads).toBe(5);
        expect(await inForce()).toEqual([share]);
      },
      T,
    );

    it(
      "an Artifact deleted by its operation: all its rows go, another's stay",
      async () => {
        await opened();
        const other = await create();
        const stays = await opened(ANN, other);
        const told: string[] = [];
        const c = call();
        const artifacts = {
          ...(c.tenant.artifacts as NonNullable<typeof c.tenant.artifacts>),
          register: new FileArtifactRegister(artifactRegisterFile(join(root, "home", "control"))),
          deleted: async (a: string) => {
            told.push(a);
            await artifactShareRows(db).dropArtifact(t.tenant, a);
          },
        };
        const got = (await artifactGet({ ...c, params: { artifact } })) as Loose;
        await artifactDelete({
          ...c,
          tenant: { ...c.tenant, artifacts },
          params: { artifact, base_rev: got.artifact.rev_token },
        });
        expect(told).toEqual([artifact]);
        expect((await index()).map((r) => r.share)).toEqual([stays]);
      },
      T,
    );

    it(
      "made void by a restore: it stays however old, for its owner to add again or take off",
      async () => {
        const share = await opened();
        await restored();
        await age(share);
        expect(await standing()).toEqual([[share, "restored"]]);
        // The Artifact is not there after the restore: no list of its shares is left to take it off.
        await app((a) => a.query(`DELETE FROM ${S}.artifacts WHERE id = $1`, [artifact]));
        expect(await standing()).toEqual([]);
        expect(await index()).toEqual([]);
      },
      T,
    );

    it(
      "the share written between reading the rows and asking the tenant: in force, not left over",
      async () => {
        at = {
          [uses + 2]: async () => {
            throw new Error("the process stopped");
          },
        };
        await expect(add("ann@example.com")).rejects.toThrow("stopped");
        await sql("UPDATE artifact_share_index SET created_at = $1", [LONG_AGO]);
        const rows = await indexedShares(db, { tenant: t.tenant });
        // As its step 2 does, late.
        const [row] = await index();
        await opened(BEN);
        await app((a) =>
          a.query(`UPDATE ${S}.artifact_shares SET id = $1, viewer = $2`, [
            row?.share,
            row?.viewer,
          ]),
        );
        expect((await standingOf(deps(), t.store, rows)).map((x) => x.standing)).toEqual([
          "in_force",
        ]);
      },
      T,
    );

    it(
      "the tenant not readable: it fails, and no row is deleted",
      async () => {
        const share = await opened();
        await ended(share);
        await age(share);
        const rows = await indexedShares(db, { tenant: t.tenant });
        const broken = {
          read: async () => {
            throw new Error("not readable");
          },
        };
        await expect(standingOf(deps(), broken as never, rows)).rejects.toThrow("not readable");
        expect(await index()).toHaveLength(1);
      },
      T,
    );

    it(
      "an invitation of the version before, stopped half way: its row is left to the scan of invitations, which ends it",
      async () => {
        await sql(
          `INSERT INTO artifact_share_index (share, user_id, account_name, tenant, artifact, viewer,
             restore_count, created_at) VALUES ('sh_half', $1, 'A name', $2, $3, 'vw_half', 0, $4)`,
          [ANN, t.tenant, artifact, LONG_AGO],
        );
        await sql(
          `INSERT INTO invitations (id, tenant, kind, token_hash, sent_by, status, created_at,
             expires_at, accepted_by, result_id, artifact)
             VALUES ('in_half', $1, 'artifact', 'h', $2, 'used', $3, $3, $4, 'sh_half', $5)`,
          [t.tenant, t.user, LONG_AGO, ANN, artifact],
        );
        expect(await standing()).toEqual([["sh_half", "unfinished"]]);
        expect((await list()).shares).toEqual([]);
        await access.sweep((e) => {
          throw e;
        });
        expect(await index()).toEqual([]);
        expect(await sql("SELECT status FROM invitations WHERE id = 'in_half'")).not.toContainEqual(
          {
            status: "used",
          },
        );
      },
      T,
    );
  });
});
