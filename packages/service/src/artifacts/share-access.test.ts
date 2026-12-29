// Sharing an Artifact by an invitation, end to end (12-artifacts/06-sharing §1, 02-architecture §9
// «Inviting and confirming»): the invitation and the index in a control database, the share in the
// owner's tenant, both real. Fictional data.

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
import { artifactRegisterFile, FileArtifactRegister } from "../artifact-register-file.ts";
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
import { type OpenTenant, type TenantPool, TenantPoolError } from "../tenant-pool.ts";
import { CheckIntervals } from "./interval.ts";
import { type ArtifactCall, artifactGet } from "./reads.ts";
import { artifactAccess } from "./share-access.ts";
import { sharedEvaluate } from "./share-evaluate.ts";
import { artifactShareRows, indexedShares, standingOf } from "./share-index.ts";
import { SHARES_MAX } from "./share-storage.ts";
import { SharedWithMe } from "./shared.ts";
import { ArtifactSharing } from "./sharing.ts";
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

let db: TenantStore;
let t: LocalTenant;
let keys: CursorKeys;
let invitations: Invitations;
let access: InvitationAccess;
let sharing: ArtifactSharing;
let mine: SharedWithMe;
/** Refuses the next use of the tenant, when set. */
let closed: TenantPoolError | undefined;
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
  const pool: Pick<TenantPool, "use"> = {
    use: async (tenant, fn) => {
      if (closed !== undefined) throw closed;
      return fn({ tenant, owner: t.user, store: t.store, anchor: t.anchor } as OpenTenant);
    },
  };
  access = new InvitationAccess({
    db,
    connect: async () =>
      TEST_BACKEND === "postgres"
        ? secondConnection(dir)
        : { write: (fn) => db.write(fn), close: async () => {} },
    control: { tenant: (id) => cp.tenant(id) },
    pool,
    kinds,
    invitations,
  });
  sharing = new ArtifactSharing({ db, pool, invitations, access, role: DEFAULT_APP_ROLE });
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
  before = found = after = async () => {};
  closed = undefined;
  await sql("UPDATE accounts SET state = 'active'");
  await sql("UPDATE tenants SET state = 'active'");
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
    "the Artifact deleted between the two steps: refused, and no share is written",
    async () => {
      const id = await accepted();
      before = async () => {
        await app((a) => a.query(`DELETE FROM ${S}.artifacts WHERE id = $1`, [artifact]));
      };
      await expect(confirm(id)).rejects.toMatchObject({
        code: "not_found",
        detail: { reason: "artifact" },
      });
      const left = await app((a) =>
        a.query(`SELECT 1 FROM ${S}.artifact_shares WHERE artifact_id = $1`, [artifact]),
      );
      expect(left.rows).toEqual([]);
    },
    T,
  );

  it(
    "refused at the first step, nothing written: the Artifact gone, a query that does not bind, too many",
    async () => {
      const nothing = async (id: string, why: string) => {
        const acceptance = await acceptanceOf(id);
        expect(await refusal(access.check({ tenant: t.tenant, id, acceptance }))).toBe(why);
        expect(await refusal(confirm(id, acceptance))).toBe(why);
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

  describe("as its owner does it", () => {
    const list = () => sharing.list(t.tenant, artifact);
    const change = (from: string, to: string) =>
      app((a) =>
        a.query(
          `UPDATE ${S}.artifact_revisions SET spec = replace(spec, $2, $3) WHERE artifact_id = $1`,
          [artifact, from, to],
        ),
      );
    const NOBODY = `ar_${"0".repeat(16)}`;

    it(
      "invited, accepted, confirmed, withdrawn: what the list gives at each step",
      async () => {
        const { invitation, token } = await sharing.invite(t.tenant, t.user, artifact);
        expect(invitation).toEqual({
          id: expect.stringMatching(/^in_/),
          artifact,
          status: "waiting",
          created_at: expect.any(String),
          expires_at: expect.any(String),
        });
        await invitations.accept(token, ANN, "A name");
        const [i] = (await list()).invitations;
        expect(i).toMatchObject({
          status: "accepted",
          account: "A name",
          code: expect.stringMatching(/^[0-9A-Z]{6}$/),
        });
        const share = await sharing.confirm(
          t.tenant,
          artifact,
          { invitation: invitation.id },
          i?.acceptance ?? "",
        );
        expect(share).toEqual({
          share: expect.stringMatching(/^sh_/),
          state: "active",
          account: "A name",
          confirmed_at: expect.any(String),
        });
        const gives = { columns: { rows: ["item"] }, params: [] };
        expect(await list()).toEqual({ invitations: [], shares: [share], gives });
        expect(await seenBy(ANN)).toEqual([["lunch"]]);

        await sharing.unshare(t.tenant, artifact, { share: share.share });
        expect(await seenBy(ANN)).toBe("not_found");
        expect(await index()).toEqual([]);
        expect(await list()).toEqual({ invitations: [], shares: [], gives });
        // Again: the same.
        await sharing.unshare(t.tenant, artifact, { share: share.share });
      },
      T,
    );

    it(
      "what it gives and each acceptance are of one moment: changed while the list is made, neither passes for the new",
      async () => {
        const [first, second] = [await accepted(ANN), await accepted(BEN)];
        const { resultId: share } = await confirm(first);
        await change('"column":"item"', '"column":"amount"');
        let uses = 0;
        const between = new ArtifactSharing({
          db,
          pool: {
            use: async (tenant, fn) => {
              const r = await fn({
                tenant,
                owner: t.user,
                store: t.store,
                anchor: t.anchor,
              } as OpenTenant);
              // After the first use, in which it is worked out.
              if (++uses === 1) await change("FROM spend", "FROM spend WHERE item <> 'x'");
              return r;
            },
          },
          invitations,
          access,
          role: DEFAULT_APP_ROLE,
        });
        const old = await between.list(t.tenant, artifact);
        expect(old.gives?.columns).toEqual({ rows: ["amount"] });
        const [of] = old.shares;
        expect(of?.changes?.queries).toEqual([]);
        const now = await list();
        for (const [was, is, which] of [
          [of?.acceptance, now.shares[0]?.acceptance, { share }],
          [old.invitations[0]?.acceptance, now.invitations[0]?.acceptance, { invitation: second }],
        ] as const) {
          expect(was).toBeDefined();
          expect(was).not.toBe(is);
          const go = (acceptance = "") => sharing.confirm(t.tenant, artifact, which, acceptance);
          expect(await refusal(go(was))).toBe("changed");
          expect((await go(is)).state).toBe("active");
        }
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
          return new ArtifactSharing({
            db,
            pool: {
              use: (tenant, fn) =>
                fn({ tenant, owner: t.user, store, anchor: t.anchor } as OpenTenant),
            },
            invitations,
            access,
            role: DEFAULT_APP_ROLE,
          }).list(t.tenant, artifact);
        };
        expect((await listing(1)).gives?.columns).toEqual({ rows: ["amount"] });
        const e = await listing(100).catch((x: unknown) => x);
        expect(e).toMatchObject({ code: "unavailable", detail: { reason: "busy" } });
      },
      T,
    );

    it(
      "one that cannot be shared now: why, and neither what it gives nor an acceptance",
      async () => {
        await accepted();
        await change("FROM spend", "FROM gone");
        const r = await list();
        expect(r).toMatchObject({ blocked: "share_unavailable" });
        expect(r).not.toHaveProperty("gives");
        expect(r.invitations[0]).toMatchObject({ status: "accepted", account: "A name" });
        expect(r.invitations[0]).not.toHaveProperty("acceptance");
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
        await accepted();
        // Of the table of the slot's own first: so what follows is for the linked one.
        const own = await list();
        expect(own).toHaveProperty("gives");
        expect(own.invitations[0]).toHaveProperty("acceptance");
        await change("FROM spend", "FROM payments");
        const r = await list();
        expect(r).toMatchObject({ blocked: "share_linked_table" });
        expect(r).not.toHaveProperty("gives");
        expect(r.invitations[0]).toMatchObject({ status: "accepted", account: "A name" });
        expect(r.invitations[0]).not.toHaveProperty("acceptance");
      },
      T,
    );

    it(
      "an accepted invitation to an Artifact deleted since does not stop the list of another",
      async () => {
        const gone = await create();
        await accepted(ANN, gone);
        const id = await accepted(BEN);
        await app((a) => a.query(`DELETE FROM ${S}.artifacts WHERE id = $1`, [gone]));
        expect((await list()).invitations).toEqual([
          expect.objectContaining({ id, status: "accepted", acceptance: expect.any(String) }),
        ]);
      },
      T,
    );

    it(
      "a share confirmed while the list is made has its account all the same",
      async () => {
        const id = await accepted();
        let uses = 0;
        const between = new ArtifactSharing({
          db,
          pool: {
            // The second use is the one that reads the shares: the index has been read by then.
            use: async (tenant, fn) => {
              if (++uses === 2) await confirm(id);
              return fn({
                tenant,
                owner: t.user,
                store: t.store,
                anchor: t.anchor,
              } as OpenTenant);
            },
          },
          invitations,
          access,
          role: DEFAULT_APP_ROLE,
        });
        expect((await between.list(t.tenant, artifact)).shares).toEqual([
          expect.objectContaining({ state: "active", account: "A name" }),
        ]);
      },
      T,
    );

    it(
      "the Artifact in the path decides: another's share or invitation is not there, and stays",
      async () => {
        const id = await accepted();
        const other = await create();
        const { acceptance = "" } = (await list()).invitations[0] ?? {};
        const at = (of: Parameters<typeof sharing.unshare>[2]) =>
          refusal(sharing.unshare(t.tenant, other, of));
        expect(await at({ invitation: id })).toBe("invitation");
        expect(
          await refusal(sharing.confirm(t.tenant, other, { invitation: id }, acceptance)),
        ).toBe("invitation");
        const { share } = await sharing.confirm(t.tenant, artifact, { invitation: id }, acceptance);
        expect(await at({ share })).toBe("share");
        expect(await refusal(sharing.confirm(t.tenant, other, { share }, ""))).toBe("share");
        expect((await sharing.list(t.tenant, other)).shares).toEqual([]);
        expect(await seenBy(ANN)).toEqual([["lunch"]]);
        // Its row gone too, only the tenant can tell.
        await sql("DELETE FROM artifact_share_index");
        expect(await at({ share })).toBe("share");
        expect((await shares())[0]?.ended).toBe(false);
        expect(await refusal(sharing.list(t.tenant, NOBODY))).toBe("artifact");
        expect(await refusal(sharing.invite(t.tenant, t.user, NOBODY))).toBe("artifact");
      },
      T,
    );

    it(
      "paused by a change, and resumed with what the list gave; an older one is refused",
      async () => {
        const { resultId: share } = await confirm(await accepted());
        await change("SELECT item, amount", "SELECT item, amount, 1 AS one");
        const [paused] = (await list()).shares;
        expect(paused).toMatchObject({
          share,
          state: "paused",
          account: "A name",
          changes: { queries: [{ name: "rows" }] },
        });
        expect(await seenBy(ANN)).toBe("paused");
        const old = paused?.acceptance ?? "";
        await change("1 AS one", "2 AS one");
        expect(await refusal(sharing.confirm(t.tenant, artifact, { share }, old))).toBe("changed");
        const again = (await list()).shares[0]?.acceptance ?? "";
        expect(await sharing.confirm(t.tenant, artifact, { share }, again)).toMatchObject({
          share,
          state: "active",
        });
        expect(await seenBy(ANN)).toEqual([["lunch"]]);
      },
      T,
    );

    it(
      "without its index row nobody is named and nothing resumed; void by a restore, both can be taken off",
      async () => {
        const lost = (await confirm(await accepted())).resultId;
        await sql("DELETE FROM artifact_share_index");
        const old = (await confirm(await accepted(BEN))).resultId;
        await app((a) =>
          a.query(`UPDATE ${S}.artifact_shares SET restore_count = -1 WHERE id = $1`, [old]),
        );
        await sql("UPDATE artifact_share_index SET restore_count = -1");
        expect((await list()).shares).toEqual([
          { share: old, state: "restored", account: "A name" },
          { share: lost, state: "account_unknown", confirmed_at: expect.any(String) },
        ]);
        expect(await refusal(sharing.confirm(t.tenant, artifact, { share: lost }, ""))).toBe(
          "share",
        );
        for (const share of [old, lost]) await sharing.unshare(t.tenant, artifact, { share });
        expect((await list()).shares).toEqual([]);
        expect((await shares()).every((x) => x.ended)).toBe(true);
      },
      T,
    );

    it(
      "withdrawn by the share's ID while its confirmation is under way: no access is left",
      async () => {
        const id = await accepted();
        before = async () => {
          const share = (await index())[0]?.share as string;
          await sharing.unshare(t.tenant, artifact, { share });
        };
        expect(await refusal(confirm(id))).not.toBe("done");
        expect(await seenBy(ANN)).toBe("not_found");
        expect(await index()).toEqual([]);
        expect((await shares()).every((x) => x.ended)).toBe(true);
      },
      T,
    );

    it(
      "an invitation withdrawn: again the same; used, refused",
      async () => {
        const id = await accepted();
        const off = () => sharing.unshare(t.tenant, artifact, { invitation: id });
        await off();
        await off();
        expect((await list()).invitations).toEqual([]);
        const used = await accepted();
        await confirm(used);
        expect(await refusal(sharing.unshare(t.tenant, artifact, { invitation: used }))).toBe(
          "invitation_used",
        );
        expect(await seenBy(ANN)).toEqual([["lunch"]]);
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
    const see = (share: string, user = ANN) => mine.evaluate(user, { share });

    it(
      "listed and evaluated by its own account only; withdrawn, neither",
      async () => {
        const { resultId: share } = await confirm(await accepted());
        const entry = { share, title: "Spending", confirmed_at: expect.any(String) };
        expect(await list()).toEqual({ shared: [entry] });
        expect(await list(BEN)).toEqual({ shared: [] });
        const unnamed = (await see(share)) as Loose;
        expect(unnamed).not.toHaveProperty("from");
        await sql(
          "INSERT INTO principal_names (tenant, principal, name) VALUES ($1, $2, 'The sharer')",
          [t.tenant, t.user],
        );
        expect(await list()).toEqual({ shared: [{ ...entry, from: "The sharer" }] });
        const seen = (await see(share)) as Loose;
        expect(seen.queries.rows.rows).toEqual([["lunch"]]);
        // The name is part of what is given: another one is a change, with the same data.
        expect(seen.from).toBe("The sharer");
        expect(await mine.evaluate(ANN, { share, ifNoneMatch: unnamed.etag })).toMatchObject({
          from: "The sharer",
          etag: seen.etag,
        });
        expect(await mine.evaluate(ANN, { share, ifNoneMatch: seen.etag })).toEqual({
          not_modified: true,
          etag: seen.etag,
        });
        expect(await refusal(see(share, BEN))).toBe("share");
        expect(await refusal(see("sh_none"))).toBe("share");
        await sharing.unshare(t.tenant, artifact, { share });
        expect(await list()).toEqual({ shared: [] });
        expect(await refusal(see(share))).toBe("share");
      },
      T,
    );

    it(
      "paused: no title, and which it is is not said; the tenant not to be opened: said so",
      async () => {
        const { resultId: share } = await confirm(await accepted());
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
        const { resultId: share } = await confirm(await accepted());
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
        const { resultId: share } = await confirm(await accepted());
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
        const { resultId: share } = await confirm(await accepted());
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
        const { resultId: share } = await confirm(await accepted());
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
        const { resultId: share } = await confirm(await accepted());
        const { resultId: other } = await confirm(await accepted(BEN));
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
        for (let i = 0; i < 3; i++)
          all.push((await confirm(await accepted(ANN, await create()))).resultId);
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
    /** The share ended in the tenant, and its row missed. */
    const ended = (share: string) =>
      app((a) =>
        a.query(`UPDATE ${S}.artifact_shares SET withdrawn_at = $2 WHERE id = $1`, [share, NOW]),
      );

    it(
      "in force stays; ended goes, by its own ID only; its invitation gone, the same",
      async () => {
        const mine = await confirm(await accepted());
        const other = await confirm(await accepted(BEN));
        expect(await standing()).toEqual([
          [mine.resultId, "in_force"],
          [other.resultId, "in_force"],
        ]);
        await ended(mine.resultId);
        expect(await standing()).toEqual([[other.resultId, "in_force"]]);
        expect((await index()).map((r) => r.share)).toEqual([other.resultId]);

        await sql("DELETE FROM invitations");
        expect(await standing()).toEqual([[other.resultId, "in_force"]]);
        await app((a) => a.query(`DELETE FROM ${S}.artifacts WHERE id = $1`, [artifact]));
        expect(await standing()).toEqual([]);
        expect(await index()).toEqual([]);
      },
      T,
    );

    it(
      "an Artifact deleted by its operation: all its rows go, another's stay",
      async () => {
        await confirm(await accepted());
        const other = await create();
        const stays = (await confirm(await accepted(ANN, other))).resultId;
        const told: string[] = [];
        const remove = async (id: string, deleted: (a: string) => Promise<void>) => {
          const c = call();
          const artifacts = {
            ...(c.tenant.artifacts as NonNullable<typeof c.tenant.artifacts>),
            register: new FileArtifactRegister(artifactRegisterFile(join(root, "home", "control"))),
            deleted,
          };
          const got = (await artifactGet({ ...c, params: { artifact: id } })) as Loose;
          await artifactDelete({
            ...c,
            tenant: { ...c.tenant, artifacts },
            params: { artifact: id, base_rev: got.artifact.rev_token },
          });
        };
        const drop = artifactShareRows(db).dropArtifact;
        await remove(artifact, async (a) => {
          told.push(a);
          await drop(t.tenant, a);
        });
        expect(told).toEqual([artifact]);
        expect((await index()).map((r) => r.share)).toEqual([stays]);
      },
      T,
    );

    it(
      "stopped half way stays, one from before a restore too: it was never given",
      async () => {
        const id = await accepted();
        before = async () => {
          throw new Error("the process stopped");
        };
        await expect(confirm(id)).rejects.toThrow("stopped");
        const share = (await index())[0]?.share;
        expect(await standing()).toEqual([[share, "unfinished"]]);
        await sql("UPDATE artifact_share_index SET restore_count = -1");
        expect(await standing()).toEqual([[share, "unfinished"]]);
      },
      T,
    );

    it(
      "given, then made void by a restore: it stays, for its owner to remove",
      async () => {
        const c = await confirm(await accepted());
        await app((a) =>
          a.query(`UPDATE ${S}.artifact_shares SET restore_count = -1 WHERE id = $1`, [c.resultId]),
        );
        await sql("UPDATE artifact_share_index SET restore_count = -1");
        expect(await standing()).toEqual([[c.resultId, "restored"]]);
        // The Artifact is not there after the restore: no list of its shares is left to take it off.
        await app((a) => a.query(`DELETE FROM ${S}.artifacts WHERE id = $1`, [artifact]));
        expect(await standing()).toEqual([]);
        expect(await index()).toEqual([]);
      },
      T,
    );

    it(
      "a restore between the two steps, confirmed again, then ended with its row missed: left over, not made void by the restore",
      async () => {
        const id = await accepted();
        before = async () => {
          // The row is of before the restore.
          await sql("UPDATE artifact_share_index SET restore_count = -1");
          throw new Error("the process stopped");
        };
        await expect(confirm(id)).rejects.toThrow("stopped");
        const share = (await index())[0]?.share;
        expect((await confirm(id)).resultId).toBe(share);
        expect(await standing()).toEqual([[share, "in_force"]]);
        await ended(share);
        expect(await standing()).toEqual([]);
        expect(await index()).toEqual([]);
      },
      T,
    );

    it(
      "finished between reading the rows and asking the tenant: in force, not left over",
      async () => {
        const id = await accepted();
        before = async () => {
          throw new Error("the process stopped");
        };
        await expect(confirm(id)).rejects.toThrow("stopped");
        const rows = await indexedShares(db, { artifact });
        const { resultId } = await confirm(id);
        expect((await standingOf(deps(), t.store, rows)).map((x) => x.standing)).toEqual([
          "in_force",
        ]);
        expect((await index()).map((r) => r.share)).toEqual([resultId]);
      },
      T,
    );

    it(
      "the tenant not readable: it fails, and no row is deleted",
      async () => {
        const c = await confirm(await accepted());
        await ended(c.resultId);
        const rows = await indexedShares(db, { user: ANN });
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
  });
});
