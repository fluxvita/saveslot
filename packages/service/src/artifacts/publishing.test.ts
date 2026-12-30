// The link of an Artifact and making it public (12-artifacts/07-public-links «1. One link, two ways
// to open it»): the link in a control database, the public share in the owner's tenant, both real.
// Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type StorageBackend, schemaDraft, type TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "../app-storage.ts";
import {
  clearAllPublic,
  LINK_PURPOSE,
  linkRow,
  linkRowSoon,
  linkTokenHash,
  tokenOf,
} from "../artifact-links.ts";
import { artifactRegisterFile, FileArtifactRegister } from "../artifact-register-file.ts";
import { ContractError } from "../contract-error.ts";
import { CursorKeys } from "../cursor.ts";
import type { InvitationAccess } from "../invitation-access.ts";
import { type HomeLock, initLocalHome } from "../local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "../local-tenant.ts";
import { initControlPlane } from "../server-control-plane.ts";
import type { OpenTenant, TenantPool } from "../tenant-pool.ts";
import { deletionArtifacts } from "./affected.ts";
import { CheckIntervals } from "./interval.ts";
import { ArtifactPublishing } from "./publishing.ts";
import { type ArtifactCall, artifactGet, artifactList } from "./reads.ts";
import { artifactShareRows } from "./share-index.ts";
import { ArtifactSharing } from "./sharing.ts";
import { artifactCreate, artifactDelete, artifactUpdate } from "./writes.ts";

type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-12T17:30:00.000Z";
const S = APP_SCHEMA;
const ORIGIN = "https://view.example/s/#t=";
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-publishing-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

let db: TenantStore;
let t: LocalTenant;
let keys: CursorKeys;
let register: FileArtifactRegister;
let pool: Pick<TenantPool, "use">;
let publishing: ArtifactPublishing;
/** Run before the use of the tenant of this number, from the next publishing on. */
let uses = 0;
let at: Record<number, () => Promise<unknown>> = {};

let n = 0;
const call = (params: Record<string, unknown> = {}): ArtifactCall => ({
  tenant: {
    tenant: t.tenant,
    store: t.store,
    anchor: t.anchor,
    connections: {} as never,
    artifacts: {
      mode: "server",
      role: DEFAULT_APP_ROLE,
      intervals: new CheckIntervals(),
      register,
      publicNamed: () => artifactShareRows(db).publicNamed(t.tenant),
    },
  },
  ctx: { ...localUserContext(t, { now: NOW }), task: `task-${++n}` },
  principal: "user",
  cursors: keys,
  params,
});
const ORDERED = "SELECT item, amount FROM spend ORDER BY item";
const spec = (sql = ORDERED, title = "Spending", more: object = {}) => ({
  spec_version: 1,
  title,
  queries: { rows: { sql } },
  blocks: [{ id: "all", type: "list", query: "rows", column: "item", ...more }],
});
let artifact: string;
let slot: string;
const create = async (): Promise<string> =>
  ((await artifactCreate(call({ slot, spec: spec() }))) as Loose).artifact.id;
const update = (base: number, s: ReturnType<typeof spec>) =>
  artifactUpdate(call({ artifact, base_rev: `${base}.0`, spec: s }));

const row = async () => {
  const r = await db.read((tx) => linkRow(tx, { tenant: t.tenant, artifact }));
  if (r === undefined) throw new Error("no link");
  return r;
};
const shares = async () =>
  (
    await t.store.write((tx) =>
      withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
        a.query<{ id: string; kind: string; ended: boolean }>(
          `SELECT id, kind, withdrawn_at IS NOT NULL AS ended FROM ${S}.artifact_shares
             WHERE artifact_id = $1 ORDER BY withdrawn_at NULLS LAST, id`,
          [artifact],
        ),
      ),
    )
  ).rows;
const inForce = async () => (await shares()).filter((x) => !x.ended).map((x) => x.id);
const state = () => publishing.state(t.tenant, artifact);
const publish = async (acceptance?: string) =>
  publishing.publish(t.tenant, artifact, acceptance ?? (await state()).acceptance ?? "");
const unpublish = () => publishing.unpublish(t.tenant, artifact);
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ContractError) return e.detail["reason"] ?? e.code;
    throw e;
  }
  return "done";
};
/** The uses of the tenant a publishing makes: whether it is there, the write, the last read. */
const [WRITE, NAMED] = [2, 3];
/** Publishes, `what` done by someone else before the use of the tenant numbered `use`. */
const publishWith = async (use: number, what: () => Promise<unknown>) => {
  const acceptance = (await state()).acceptance ?? "";
  uses = 0;
  at = { [use]: what };
  return refusal(publishing.publish(t.tenant, artifact, acceptance));
};

const tidy = () => artifactShareRows(db).tidy(t.tenant, t.store, DEFAULT_APP_ROLE);
/** Whether it is public, as each place that tells it says: all of them the same. */
const isPublic = async (): Promise<boolean> => {
  const list = ((await artifactList(call({ limit: 100 }))) as Loose).artifacts;
  const got = ((await artifactGet(call({ artifact }))) as Loose).artifact;
  const { rows } = await t.store.write((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
      a.query<{ slot_id: string }>(`SELECT slot_id FROM ${S}.artifacts WHERE id = $1`, [artifact]),
    ),
  );
  const deleted = await deletionArtifacts(
    call().tenant,
    rows[0]?.slot_id ?? "",
    "deletion_preview",
    (e, f) => {
      throw new Error(`${e} ${JSON.stringify(f)}`);
    },
  );
  const of = (l: Loose[]) => l.find((x) => x.id === artifact)?.public === true;
  const said = [
    of(list),
    got.public === true,
    of(deleted as Loose[]),
    (await state()).access === "anyone",
  ];
  expect(new Set(said).size, JSON.stringify(said)).toBe(1);
  return said[0] as boolean;
};
/** A publishing that waits where the link is about to name its share. */
const halfWay = async () => {
  const [here, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let writes = 0;
  const own = new ArtifactPublishing({
    db: {
      read: (f) => db.read(f),
      write: async (f) => {
        if (++writes === 2) {
          here.resolve();
          await go.promise;
        }
        return db.write(f);
      },
    },
    pool,
    keys,
    role: DEFAULT_APP_ROLE,
    address: (token) => `${ORIGIN}${token}`,
  });
  const done = refusal(own.publish(t.tenant, artifact, (await state()).acceptance ?? ""));
  await Promise.race([here.promise, done]);
  return () => {
    go.resolve();
    return done;
  };
};
const V2 = "SELECT item, amount FROM spend";
const V3 = "SELECT item, amount FROM spend ORDER BY amount";
/** Confirmed this long ago. */
const aged = (ms: number) =>
  t.store.write((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
      a.query(`UPDATE ${S}.artifact_shares SET confirmed_at = $2 WHERE artifact_id = $1`, [
        artifact,
        new Date(Date.now() - ms).toISOString(),
      ]),
    ),
  );

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  register = new FileArtifactRegister(artifactRegisterFile(join(home, "control")));
  db = await backend.open({ kind: "pglite", dir: join(root, "control") }, { create: true });
  await initControlPlane(db);
  await db.write((tx) =>
    tx.query(
      "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c', 'd', 'active')",
      [t.tenant, t.user],
    ),
  );
  pool = {
    use: async (tenant, fn) => {
      const first = at[++uses];
      if (first !== undefined) {
        at = {};
        await first();
      }
      return fn({ tenant, owner: t.user, store: t.store, anchor: t.anchor } as OpenTenant);
    },
  };
  publishing = new ArtifactPublishing({
    db,
    pool,
    keys,
    role: DEFAULT_APP_ROLE,
    address: (token) => `${ORIGIN}${token}`,
  });
}, T);
afterAll(async () => {
  await db?.close();
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  at = {};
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
  artifact = await create();
}, T);

it(
  "one link: made once, the same when published, stopped and published again; no token is stored",
  async () => {
    expect(await state()).toEqual({ access: "added", acceptance: expect.any(String) });
    const r = (await publishing.link(t.tenant, artifact)) as { link: string };
    const token = r.link.slice(ORIGIN.length);
    expect(r.link.startsWith(ORIGIN)).toBe(true);
    expect(await publishing.link(t.tenant, artifact)).toEqual(r);
    const stored = await row();
    expect(stored.tokenHash).toBe(linkTokenHash(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    const p = await publish();
    expect(p).toMatchObject({ share: expect.stringMatching(/^sh_/), state: "active" });
    expect(await state()).toMatchObject({ access: "anyone", link: r.link, public: p });
    expect(await inForce()).toEqual([p.share]);
    await unpublish();
    expect(await state()).toEqual({
      access: "added",
      link: r.link,
      acceptance: expect.any(String),
    });
    expect(await inForce()).toEqual([]);
    const again = await publish();
    expect(again.share).not.toBe(p.share);
    expect((await state()).link).toBe(r.link);
  },
  T,
);

it(
  "refused: published already, not what was shown, an Artifact that is not there",
  async () => {
    const before = (await state()).acceptance ?? "";
    await update(1, spec("SELECT item, amount FROM spend"));
    expect(await refusal(publish(before))).toBe("changed");
    expect(await shares()).toEqual([]);
    await publish();
    expect(await refusal(publish())).toBe("already_public");
    const { generation } = await row();
    artifact = `ar_${"0".repeat(16)}`;
    for (const f of [publish, unpublish, () => publishing.link(t.tenant, artifact)])
      expect(await refusal(f())).toBe("artifact");
    expect(generation).toBe(1);
  },
  T,
);

it(
  "paused by a change of the query, with what changed; published again it is the same share",
  async () => {
    const { share } = await publish();
    await update(1, spec("SELECT item, amount FROM spend"));
    const paused = await state();
    expect(paused).toMatchObject({
      access: "anyone",
      public: { share, state: "paused", changes: { queries: [{ name: "rows" }] } },
    });
    expect(paused.public?.acceptance).toBe(paused.acceptance);
    expect(await publish()).toMatchObject({ share, state: "active" });
    expect((await row()).generation).toBe(2);
  },
  T,
);

it(
  "the words changed since it was published are told, and the layout or words put back are not",
  async () => {
    await publish();
    const told = async () => (await state()).public?.text_changed_at;
    expect(await told()).toBeUndefined();
    await update(1, spec(ORDERED, "Spending", { width: "half" }));
    expect(await told()).toBeUndefined();
    await update(2, spec(ORDERED, "Income"));
    expect(await told()).toBe(NOW);
    expect((await state()).public?.state).toBe("active");
    await update(3, spec());
    expect(await told()).toBeUndefined();
  },
  T,
);

it(
  "resetting: a new link, still public; the old one is of no row",
  async () => {
    const { share } = await publish();
    const old = await row();
    const r = await publishing.reset(t.tenant, artifact);
    const now = await row();
    expect(now.tokenHash).not.toBe(old.tokenHash);
    expect(now.public?.share).toBe(share);
    expect(await state()).toMatchObject({ access: "anyone", ...r });
  },
  T,
);

it.each([
  ["before the share is written", WRITE],
  ["before the last read", NAMED],
])(
  "stopped by its owner %s: it does not become public",
  async (_, use) => {
    await publishing.link(t.tenant, artifact);
    expect(await publishWith(use, unpublish)).not.toBe("done");
    expect(await state()).toMatchObject({ access: "added" });
    expect((await row()).public).toBeUndefined();
    expect(await inForce()).toEqual([]);
  },
  T,
);

it(
  "another one finished meanwhile: it stays public, and this one writes and ends nothing",
  async () => {
    const acceptance = (await state()).acceptance;
    const other = await publishWith(WRITE, () => publish(acceptance));
    expect(other).toBe("changed");
    expect((await state()).public?.state).toBe("active");
    expect(await inForce()).toEqual([(await row()).public?.share]);
  },
  T,
);

it(
  "a share the link does not name, left by a publishing stopped half way, ends with the next one",
  async () => {
    const { share } = await publish();
    await db.write((tx) =>
      tx.query(
        "UPDATE artifact_links SET public_share = NULL, public_restore_count = NULL WHERE artifact = $1",
        [artifact],
      ),
    );
    expect((await state()).access).toBe("added");
    const again = await publish();
    expect(await inForce()).toEqual([again.share]);
    expect(again.share).not.toBe(share);
  },
  T,
);

it(
  "made before a restore: listed as restored, not public, and published again with the same link",
  async () => {
    const { share } = await publish();
    const { link } = await state();
    await db.write((tx) =>
      tx.query("UPDATE artifact_links SET public_restore_count = -1 WHERE artifact = $1", [
        artifact,
      ]),
    );
    await t.store.write((tx) =>
      withAppStorage(tx, DEFAULT_APP_ROLE, (a) => a.query(`DELETE FROM ${S}.artifact_shares`)),
    );
    expect(await state()).toMatchObject({
      access: "added",
      public: { share, state: "restored" },
    });
    expect(await publish()).toMatchObject({ state: "active" });
    expect(await state()).toMatchObject({ access: "anyone", link });
  },
  T,
);

it(
  "its key gone from the key file: the link is lost until it is reset",
  async () => {
    await publishing.link(t.tenant, artifact);
    const held = keys.derive(LINK_PURPOSE);
    expect(tokenOf(held, await row())).toBeDefined();
    const other = new ArtifactPublishing({
      db,
      pool,
      keys: { derive: () => ({ current: "k2", byId: new Map([["k2", Buffer.alloc(32, 7)]]) }) },
      role: DEFAULT_APP_ROLE,
      address: (token) => `${ORIGIN}${token}`,
    });
    expect(await other.link(t.tenant, artifact)).toEqual({ link_lost: true });
    expect(await other.state(t.tenant, artifact)).toMatchObject({ link_lost: true });
    expect(await other.reset(t.tenant, artifact)).toEqual({
      link: expect.stringContaining(ORIGIN),
    });
    // Rotated, the old key still held: either computes it.
    const [k2] = [Buffer.alloc(32, 7)];
    const both = { current: "k1", byId: new Map([...held.byId, ["k2", k2]]) };
    expect(tokenOf(both, await row())).toBeDefined();
  },
  T,
);

it(
  "deleted: its link goes, one missed goes with the next cleanup, and other links stay",
  async () => {
    const rows = artifactShareRows(db);
    await publish();
    const [kept, { link }] = [artifact, await row()];
    for (const clean of [
      (id: string) => rows.dropArtifact(t.tenant, id),
      () => rows.tidy(t.tenant, t.store, DEFAULT_APP_ROLE),
    ]) {
      artifact = await create();
      await publish();
      await artifactDelete(call({ artifact, base_rev: "1.0" }));
      await clean(artifact);
      expect(await db.read((tx) => linkRow(tx, { tenant: t.tenant, artifact }))).toBeUndefined();
    }
    artifact = kept;
    expect((await row()).link).toBe(link);
    expect((await state()).public?.state).toBe("active");
  },
  T,
);

it(
  "the cleanup ends a public share no link names once it is 15 minutes old, and no other",
  async () => {
    const MINUTE = 60_000;
    const { share } = await publish();
    await aged(24 * 60 * MINUTE);
    await tidy();
    expect(await inForce()).toEqual([share]);
    await db.write((tx) =>
      tx.query(
        "UPDATE artifact_links SET public_share = NULL, public_restore_count = NULL WHERE artifact = $1",
        [artifact],
      ),
    );
    await aged(14 * MINUTE);
    await tidy();
    expect(await inForce()).toEqual([share]);
    await aged(16 * MINUTE);
    await tidy();
    expect(await inForce()).toEqual([]);
  },
  T,
);

it(
  "everything stopped at once: how many were public, and a publishing in progress is voided",
  async () => {
    await db.write(clearAllPublic);
    await publish();
    expect(await db.write(clearAllPublic)).toBe(1);
    expect(await state()).toMatchObject({ access: "added" });
    expect(await publishWith(NAMED, () => db.write(clearAllPublic))).toBe("changed");
    // The share left in the tenant gives nothing: no link names it, and the cleanup ends it.
    expect((await row()).public).toBeUndefined();
    expect((await state()).access).toBe("added");
  },
  T,
);

it(
  "everything stopped at once between the two writes of a publishing, one never public before: it does not become public",
  async () => {
    const go = await halfWay();
    expect(await db.write(clearAllPublic)).toBe(0);
    expect(await go()).toBe("changed");
    expect(await isPublic()).toBe(false);
    expect(await inForce()).toEqual([]);
  },
  T,
);

it(
  "the link reset while it is being resumed: resumed, with the new link",
  async () => {
    const { share } = await publish();
    await update(1, spec(V2));
    const go = await halfWay();
    const { link } = await publishing.reset(t.tenant, artifact);
    expect(await go()).toBe("done");
    expect(await state()).toMatchObject({ link, public: { share, state: "active" } });
    expect(await isPublic()).toBe(true);
  },
  T,
);

it(
  "resumed twice at once, the query changed between: neither ends the share",
  async () => {
    const { share } = await publish();
    await update(1, spec(V2));
    const first = await halfWay();
    await update(2, spec(V3));
    const second = await halfWay();
    expect(await first()).toBe("done");
    expect(await second()).toBe("done");
    expect((await state()).public).toMatchObject({ share, state: "active" });
    expect(await isPublic()).toBe(true);
  },
  T,
);

it(
  "stopped while it is being resumed: it stays stopped",
  async () => {
    await publish();
    await update(1, spec(V2));
    const go = await halfWay();
    await unpublish();
    expect(await go()).toBe("changed");
    expect(await isPublic()).toBe(false);
    expect(await inForce()).toEqual([]);
  },
  T,
);

it(
  "published by another between the two writes of a stop: that one stays",
  async () => {
    await publishing.link(t.tenant, artifact);
    const { acceptance } = await state();
    uses = 0;
    at = { 2: () => publish(acceptance) };
    await unpublish();
    expect(await isPublic()).toBe(true);
    expect(await inForce()).toEqual([(await row()).public?.share]);
  },
  T,
);

it(
  "the cleanup beside a publishing it takes for a stopped one: never a success that is then ended",
  async () => {
    for (const named of ["before", "after"]) {
      artifact = await create();
      const go = await halfWay();
      await aged(16 * 60_000);
      let done: unknown;
      await artifactShareRows(db).tidy(
        t.tenant,
        {
          read: (f) => t.store.read(f),
          write: async (f) => {
            if (named === "before") done = await go();
            return t.store.write(f);
          },
        },
        DEFAULT_APP_ROLE,
      );
      done ??= await go();
      expect([named, done, await isPublic()]).toEqual(
        named === "before" ? [named, "done", true] : [named, "busy", false],
      );
    }
  },
  T,
);

it(
  "the control database put back from before a stop: told as not public, and the cleanup takes it off the link",
  async () => {
    await publish();
    const was = await row();
    await unpublish();
    await db.write((tx) =>
      tx.query(
        `UPDATE artifact_links SET public_share = $2, public_restore_count = $3, generation = $4
          WHERE artifact = $1`,
        [artifact, was.public?.share ?? "", was.public?.restores ?? 0, was.generation],
      ),
    );
    expect(await isPublic()).toBe(false);
    await tidy();
    expect((await row()).public).toBeUndefined();
    expect((await row()).generation).toBeGreaterThan(was.generation);
  },
  T,
);

it(
  "made before a restore: no place tells it as public",
  async () => {
    await publish();
    await db.write((tx) =>
      tx.query("UPDATE artifact_links SET public_restore_count = -1 WHERE artifact = $1", [
        artifact,
      ]),
    );
    await t.store.write((tx) =>
      withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
        a.query(`UPDATE ${S}.artifact_shares SET restore_count = -1 WHERE artifact_id = $1`, [
          artifact,
        ]),
      ),
    );
    expect(await isPublic()).toBe(false);
    // Kept for its owner to be told.
    await tidy();
    expect((await state()).public?.state).toBe("restored");
  },
  T,
);

it(
  "artifact.unshare takes no public share",
  async () => {
    const { share } = await publish();
    const sharing = new ArtifactSharing({
      db,
      pool,
      role: DEFAULT_APP_ROLE,
      invitations: {} as never,
      access: {} as InvitationAccess,
    });
    expect(await refusal(sharing.unshare(t.tenant, artifact, { share }))).toBe("share");
    expect(await isPublic()).toBe(true);
  },
  T,
);

it(
  "the tenant cannot be opened: stopped, and the link reset, all the same",
  async () => {
    await publish();
    const { tokenHash } = await row();
    const shut = new ArtifactPublishing({
      db,
      pool: {
        use: async () => {
          throw new ContractError("unavailable", "x", { reason: "busy" });
        },
      },
      keys,
      role: DEFAULT_APP_ROLE,
      address: (token) => `${ORIGIN}${token}`,
    });
    const { link } = await shut.reset(t.tenant, artifact);
    expect(link).toBe((await state()).link);
    expect((await row()).tokenHash).not.toBe(tokenHash);
    await shut.unpublish(t.tenant, artifact);
    expect(await isPublic()).toBe(false);
  },
  T,
);

it(
  "the control database slow while the tenant waits for it: given up",
  async () => {
    const never = { read: () => new Promise<never>(() => {}) };
    await expect(linkRowSoon(never, { tenant: t.tenant, artifact }, 20)).rejects.toMatchObject({
      code: "unavailable",
      detail: { reason: "busy" },
    });
  },
  T,
);

it(
  "the Artifact changed between what was read and what is written: what is written is of the change",
  async () => {
    // The words alone: the share hash stays, and so does what the owner was shown.
    const store = t.store;
    let once = true;
    const own = new ArtifactPublishing({
      db,
      pool: {
        use: (tenant, fn) =>
          fn({
            tenant,
            owner: t.user,
            anchor: t.anchor,
            store: Object.assign(Object.create(store), {
              read: store.read.bind(store),
              write: async (f: never) => {
                if (once) {
                  once = false;
                  await update(1, spec(ORDERED, "Renamed"));
                }
                return store.write(f);
              },
            }),
          } as unknown as OpenTenant),
      },
      keys,
      role: DEFAULT_APP_ROLE,
      address: (token) => `${ORIGIN}${token}`,
    });
    const p = await own.publish(t.tenant, artifact, (await state()).acceptance ?? "");
    expect(p).toMatchObject({ state: "active" });
    // The words hash kept is of the new title: nothing changed since the confirmation.
    expect(p).not.toHaveProperty("text_changed_at");
  },
  T,
);
