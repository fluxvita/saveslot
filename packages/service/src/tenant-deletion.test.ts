// A whole tenant's deletion from the server (docs/zh-CN/spec/02-architecture.md §9
// «Deleting a whole tenant (server mode)», §7 «Background tasks»; 06-cli §4.1 `server tenant delete`): started, withdrawn,
// carried out in steps ① to ④, and what the scan logs.
// The control plane and the local accounts are the real ones on a test storage; a database of a
// cell is a storage of the test backend. Dropping the tenant's databases and the instance's step
// are recorded, not run: their PostgreSQL side is store-postgres's tenant-drop.test.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  META_KEYS,
  type StorageBackend,
  type TenantRef,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { oneTransaction } from "../../test-backend/src/one-transaction.fixture.ts";
import { recordedCellItem } from "./config-fingerprint.ts";
import { AS_CONTROL_FORMAT_5 } from "./control-format.fixture.ts";
import {
  type DeletionWaiting,
  isFrozen,
  type TenantEntry,
  type TenantId,
} from "./control-plane.ts";
import { upgradeTables } from "./control-tables.ts";
import { initExternalLogin } from "./external-identity.ts";
import type { ImportHold, ImportHolders } from "./import-holders.ts";
import { addLocalUser, initLocalAccounts, type LocalAccounts } from "./local-accounts.ts";
import { useScryptForTests } from "./local-passwords.ts";
import { initOAuthTables } from "./oauth-store.ts";
import {
  CONTROL_TABLES,
  type ControlDb,
  initControlPlane,
  type ServerControlPlane,
} from "./server-control-plane.ts";
import {
  DELETION_ID,
  type DeletionStepFailed,
  errorKind,
  type ScanEvent,
  type TenantDeletionDeps,
  TenantDeletionError,
  TenantDeletions,
} from "./tenant-deletion.ts";
import { tokenHash } from "./tokens.ts";
import { initWebTables } from "./web-sessions.ts";

const T = 120_000;
const NOW = "2026-12-04T10:00:00.000Z";
const CELL = "cell_a";
const root = mkdtempSync(join(tmpdir(), "saveslot-tenant-deletion-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

/** Databases the test has made unreachable, or not there (3D000), by name. */
const unreachable = new Set<string>();
const missing = new Set<string>();
/** Databases whose connection is lost once open, at its next write. */
const lost = new Set<string>();
/** Databases that open, then answer no read until their connection is cut. */
const mute = new Set<string>();
/** Of those, the ones whose connection was cut. */
const severed = new Set<string>();
/** Waited for before an opening goes on, by the database's name. */
let stalled: (database: string) => Promise<void> | undefined = () => undefined;
/** A database's name answered by another's storage. */
const redirect = new Map<string, string>();
/** Told of each opening, by the database's name. */
let onOpen: (database: string) => void = () => {};
const backend: StorageBackend = {
  open: async (ref: TenantRef, opts) => {
    if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
    onOpen(ref.database);
    await stalled(ref.database);
    if (unreachable.has(ref.database)) {
      throw Object.assign(new Error("gone"), { code: "connection_failed" });
    }
    if (missing.has(ref.database)) {
      throw Object.assign(new Error("no database"), { code: "store_not_found", sqlState: "3D000" });
    }
    const store = await testBackend().open(
      { kind: "pglite", dir: join(root, ref.cell, redirect.get(ref.database) ?? ref.database) },
      opts,
    );
    if (mute.has(ref.database)) {
      let cut: (e: Error) => void = () => {};
      const ended = new Promise<never>((_, no) => {
        cut = no;
      });
      ended.catch(() => {});
      const connected: TenantStore = store;
      connected.read = () => ended;
      connected.sever = () => {
        severed.add(ref.database);
        cut(Object.assign(new Error("cut"), { code: "connection_failed" }));
      };
    }
    if (lost.has(ref.database)) {
      store.write = async () => {
        throw Object.assign(new Error("lost"), { code: "connection_failed" });
      };
    }
    return store;
  },
};

/** Holder locks within the one process of these tests: a tenant held is refused to another. */
const heldNow = new Set<string>();
const holders: ImportHolders = {
  held: async (t) => heldNow.has(t),
  take: async (t) => {
    if (heldNow.has(t)) return undefined;
    heldNow.add(t);
    const hold: Partial<ImportHold> = {
      release: async () => {
        heldNow.delete(t);
      },
      // As the real one does: the mark, when it is still this import's.
      clear: async (importId) => {
        await control.write((tx) =>
          tx.query("UPDATE tenants SET import_holder = NULL WHERE id = $1 AND import_holder = $2", [
            t,
            importId,
          ]),
        );
      },
    };
    return hold as ImportHold;
  },
};

let control: TenantStore;
let cp: ServerControlPlane;
let accounts: LocalAccounts;
beforeAll(async () => {
  useScryptForTests({ N: 2 ** 10, r: 8, p: 1 });
  control = await testBackend().open(
    { kind: "pglite", dir: join(root, "control") },
    { create: true },
  );
  cp = await initControlPlane(control);
  accounts = await initLocalAccounts(control);
  await initOAuthTables(control);
  await initWebTables(control);
  await initExternalLogin(control);
}, T);
afterAll(async () => {
  await control?.close();
}, T);

/** What the deletion did to the cell, and what a case makes its steps meet. */
interface Cell {
  dropped: string[];
  residues: number;
  dropFails?: unknown;
  residue?: { done: true } | { missing: readonly string[] };
  /** The step that finds itself on another server than the one ① recorded. */
  elsewhere?: "drop" | "residue";
  /** Why ① cannot say it is on the recorded server. */
  unknown?: DeletionWaiting;
  /** Asked which server it is, it never answers. */
  silent?: boolean;
  /** What is on the server in use, once the former one is declared gone; none when left out. */
  here?: "same" | "not_in_use" | DeletionWaiting | Error | { names?: string[]; beyond?: string[] };
  onDrop?: () => Promise<unknown>;
  /** The former server, declared gone, is where the cell is, and not the deployment's. */
  notInUse?: boolean;
  /** During that look. */
  onLook?: () => Promise<unknown>;
  /** How the tenant's own connection there compares with it. */
  storeOn?: "same" | DeletionWaiting;
  /** The server each step was given to compare with. */
  asked?: (string | undefined)[];
}

/** The one server the test's cell is on, as the deployment records it. */
/** The server the cell is on when it is another. */
const OTHER = "system_identifier:7002";
const SERVER = "system_identifier:one";

/** The deletions over the control database, one transaction at a time as the server's runs them. */
function deletions(
  cell: Cell = { dropped: [], residues: 0 },
  db: ControlDb = oneTransaction(control),
  identity: TenantDeletionDeps["identity"] = { kind: "local" },
): TenantDeletions {
  const deps: TenantDeletionDeps = {
    db,
    holders,
    backend,
    identity,
    // Reads what is recorded, as the server does; a read it may not make here fails, and says no.
    recordedServer: async (c, { tx } = {}) => {
      await recordedCellItem(db, tx);
      if (cell.silent === true) return new Promise<never>(() => {});
      if (cell.unknown !== undefined) return cell.unknown;
      return c === CELL || c === "cell_b" ? { server: SERVER } : undefined;
    },
    dropDatabases: async (e, server, inUse) => {
      if (inUse && cell.notInUse === true) return "not_in_use";
      cell.asked?.push(server);
      await cell.onDrop?.();
      if (cell.dropFails !== undefined) throw cell.dropFails;
      if (cell.elsewhere === "drop") return "other_server";
      if (e.ref.kind === "postgres") cell.dropped.push(e.ref.database);
      return "dropped";
    },
    instanceResidue: async (_, server) => {
      cell.asked?.push(server);
      if (cell.elsewhere === "residue") return { waits: "other_server" };
      cell.residues++;
      return cell.residue ?? { done: true };
    },
    databasesHere: async (e) => {
      const h = cell.here ?? { names: [], beyond: [] };
      if (h instanceof Error) throw h;
      await cell.onLook?.();
      if (typeof h === "string") return h;
      return { server: OTHER, names: h.names ?? [dbOf(e)], beyond: h.beyond ?? [] };
    },
    storeOn: async (_, server) =>
      server === OTHER ? (cell.storeOn ?? "same") : ("other_server" as const),
    discardStaging: async () => {},
    outOfReach: (e) => (e as { code?: unknown })?.code === "connection_failed",
    noAnswer: (e) => (e as { code?: unknown })?.code === "connection_failed",
    freezeLockWaitMs: 2_000,
  };
  return new TenantDeletions(deps);
}

let names = 0;
/** A local account with its tenant, made as `server user add` makes them. */
async function account(
  cell = CELL,
): Promise<{ name: string; tenant: TenantId; entry: TenantEntry }> {
  const name = `user${++names}`;
  const r = await addLocalUser(accounts, {
    control: cp,
    backend,
    name,
    password: "a long enough password",
    cell,
    cells: new Set([cell]),
    now: NOW,
    holders,
  });
  const entry = await cp.tenant(r.tenant);
  if (entry === undefined) throw new Error("no tenant");
  return { name, tenant: r.tenant, entry };
}

const dbOf = (e: TenantEntry) => (e.ref.kind === "postgres" ? e.ref.database : "");

/** The freeze the tenant's `meta` records; undefined when none. */
async function freezeOf(e: TenantEntry): Promise<string | undefined> {
  const s = await backend.open(e.ref, {});
  try {
    const r = await s.read((tx) =>
      tx.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [
        META_KEYS.deletionFreeze,
      ]),
    );
    return r.rows[0]?.value;
  } finally {
    await s.close();
  }
}

async function setFreeze(e: TenantEntry, value: string | undefined): Promise<void> {
  const s = await backend.open(e.ref, {});
  try {
    await s.write(async (tx) => {
      await tx.query("DELETE FROM meta WHERE key = $1", [META_KEYS.deletionFreeze]);
      if (value !== undefined) {
        await tx.query("INSERT INTO meta (key, value) VALUES ($1, $2)", [
          META_KEYS.deletionFreeze,
          value,
        ]);
      }
    });
  } finally {
    await s.close();
  }
}

const rowOf = async (t: TenantId) =>
  (
    await control.read((tx) =>
      tx.query<{ state: string; deletion: string | null; deletion_unconfirmed: string | null }>(
        "SELECT state, deletion, deletion_unconfirmed FROM tenants WHERE id = $1",
        [t],
      ),
    )
  ).rows[0];

const accountThere = async (name: string) =>
  (await control.read((tx) => tx.query("SELECT 1 FROM accounts WHERE name = $1", [name]))).rows
    .length > 0;

describe("starting and withdrawing", () => {
  it(
    "previews without changing anything, then freezes the tenant in both places",
    async () => {
      const a = await account();
      const d = deletions();
      const p = await d.preview({ user: a.name }, { graceS: 3600 });
      expect(p).toMatchObject({ kind: "tenant", tenant: a.tenant, database: "present", slots: 0 });
      expect(await rowOf(a.tenant)).toMatchObject({ state: "active", deletion: null });

      const s = await d.start({ user: a.name }, { graceS: 3600 });
      expect(s).toMatchObject({ kind: "started", tenant: a.tenant });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      expect(s.deletion).toMatch(DELETION_ID);
      expect(await rowOf(a.tenant)).toMatchObject({ state: "deleting", deletion: s.deletion });
      expect(await freezeOf(a.entry)).toBe(s.deletion);
      const entry = await cp.tenant(a.tenant);
      expect(entry !== undefined && isFrozen(entry)).toBe(true);
      // Effective state as before; the deletion beside it.
      expect(entry).toMatchObject({
        state: "active",
        deletion: { id: s.deletion, state: "deleting" },
      });

      // Asked again: the one in progress, as it is.
      expect(await d.start({ tenant: a.tenant }, { graceS: 3600 })).toMatchObject({
        kind: "in_progress",
        deletion: s.deletion,
        dueAt: s.dueAt,
      });
      expect(await d.status(s.deletion)).toMatchObject({ state: "deleting", overdue: false });
    },
    T,
  );

  it(
    "previews the deletions falling due in the grace period, the whole slots' apart from the privacy deletions",
    async () => {
      const a = await account();
      const d = deletions();
      const at = (ms: number) => new Date(Date.now() + ms).toISOString();
      const entry = (n: number, dueAt: string) => ({
        deletion: `pi_${String(n).padStart(16, "0")}`,
        kind: "privacy" as const,
        state: "pending" as const,
        dueAt,
        confirmedSeq: n,
        sources: [],
        positions: [],
      });
      const slotEntry = (n: number, dueAt: string) => ({
        ...entry(n, dueAt),
        kind: "slot" as const,
        slotId: `sl_${String(n).padStart(16, "0")}`,
        deletions: [],
      });
      // Within the hour's grace: two privacy deletions and one whole slot's; past it, one of
      // each, not counted; carried out already, not counted.
      for (const e of [
        entry(1, at(60_000)),
        { ...entry(2, at(120_000)), heldUntil: at(180_000) },
        slotEntry(3, at(60_000)),
        entry(4, at(2 * 3_600_000)),
        slotEntry(5, at(2 * 3_600_000)),
        // Due in the grace period, and held past it: not counted; held within it, counted (one of
        // the two).
        { ...entry(7, at(60_000)), heldUntil: at(2 * 3_600_000) },
        { ...slotEntry(6, at(60_000)), state: "executed" as const },
      ])
        await cp.anchors.putDeletion(a.tenant, e as never);
      expect(await d.preview({ user: a.name }, { graceS: 3600 })).toMatchObject({
        kind: "tenant",
        privacyDeletions: 2,
        slotDeletions: 1,
      });
    },
    T,
  );

  it(
    "withdraws in the grace period: the freeze cleared, the row put back",
    async () => {
      const a = await account();
      const d = deletions();
      const s = await d.start({ tenant: a.tenant }, { graceS: 3600 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      expect(await d.withdraw(s.deletion)).toEqual({
        kind: "withdrawn",
        tenant: a.tenant,
        deletion: s.deletion,
      });
      expect(await rowOf(a.tenant)).toMatchObject({ state: "active", deletion: null });
      expect(await freezeOf(a.entry)).toBeUndefined();
      expect(await d.status(s.deletion)).toMatchObject({ state: "withdrawn" });
      await expect(d.withdraw(s.deletion)).rejects.toMatchObject({
        code: "refused",
        why: "withdrawn",
      });
      await expect(d.withdraw("td_00000000000000000000000000")).rejects.toMatchObject({
        code: "not_found",
      });
    },
    T,
  );

  it(
    "records a withdrawal whose storage is out of reach, and a scan finishes it",
    async () => {
      const a = await account();
      const d = deletions();
      const s = await d.start({ tenant: a.tenant }, { graceS: 3600 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      unreachable.add(dbOf(a.entry));
      try {
        expect(await d.withdraw(s.deletion)).toMatchObject({ kind: "withdrawal_pending" });
        expect(await rowOf(a.tenant)).toMatchObject({
          state: "unconfirmed",
          deletion_unconfirmed: "withdrawal_pending",
        });
        // Still frozen as far as the outside goes? No: unconfirmed is not frozen.
        const e = await cp.tenant(a.tenant);
        expect(e !== undefined && isFrozen(e)).toBe(false);
        // A scan while it is out of reach: expected, nothing logged.
        const failed: DeletionStepFailed[] = [];
        await d.scan(
          () => {},
          (t, f) => {
            if (t === a.tenant) failed.push(f);
          },
        );
        expect(failed).toEqual([]);
      } finally {
        unreachable.delete(dbOf(a.entry));
      }
      await d.scan(
        () => {},
        () => {},
      );
      expect(await rowOf(a.tenant)).toMatchObject({ state: "active", deletion: null });
      expect(await freezeOf(a.entry)).toBeUndefined();
    },
    T,
  );

  it(
    "refuses, as deleted, a start whose tenant's deletion was completed between its look and its lock, its storage still there or not",
    async () => {
      for (const gone of [false, true]) {
        const a = await account();
        const other = deletions();
        const db = oneTransaction(control);
        let done = false;
        const d = deletions(undefined, {
          // Right after the start's first read of the row.
          read: async (fn) => {
            const r = await db.read(fn);
            if (!done) {
              done = true;
              await other.start({ tenant: a.tenant }, { graceS: 0 });
              expect(await other.carryOut(a.tenant)).toMatchObject({ residue: "done" });
              if (gone) unreachable.add(dbOf(a.entry));
            }
            return r;
          },
          write: db.write,
        });
        try {
          await expect(d.start({ tenant: a.tenant }, { graceS: 3600 })).rejects.toMatchObject({
            code: "refused",
            why: "deleted",
          });
        } finally {
          unreachable.delete(dbOf(a.entry));
        }
        expect(done).toBe(true);
      }
    },
    T,
  );

  it(
    "refuses an unreachable tenant's start, and a missing database's but with the operator's word",
    async () => {
      const a = await account();
      const d = deletions();
      unreachable.add(dbOf(a.entry));
      try {
        await expect(d.start({ tenant: a.tenant }, { graceS: 3600 })).rejects.toMatchObject({
          code: "unavailable",
          why: "unreachable",
        });
      } finally {
        unreachable.delete(dbOf(a.entry));
      }
      missing.add(dbOf(a.entry));
      try {
        await expect(d.start({ tenant: a.tenant }, { graceS: 3600 })).rejects.toMatchObject({
          code: "refused",
          why: "database_missing",
        });
        expect(await rowOf(a.tenant)).toMatchObject({ state: "active", deletion: null });
        const s = await d.start({ tenant: a.tenant }, { graceS: 3600, databaseMissing: true });
        expect(s).toMatchObject({ kind: "started" });
      } finally {
        missing.delete(dbOf(a.entry));
      }
      const b = await account();
      await expect(
        d.start({ tenant: b.tenant }, { graceS: 3600, databaseMissing: true }),
      ).rejects.toMatchObject({ code: "refused", why: "database_present" });
    },
    T,
  );

  it(
    "refuses a tenant a creation or an import holds, and an unknown one",
    async () => {
      const a = await account();
      const d = deletions();
      await control.write((tx) =>
        tx.query("UPDATE tenants SET import_holder = 'im_x' WHERE id = $1", [a.tenant]),
      );
      heldNow.add(a.tenant);
      try {
        await expect(d.start({ tenant: a.tenant }, { graceS: 3600 })).rejects.toMatchObject({
          code: "unavailable",
          why: "busy",
        });
      } finally {
        heldNow.delete(a.tenant);
        await control.write((tx) =>
          tx.query("UPDATE tenants SET import_holder = NULL WHERE id = $1", [a.tenant]),
        );
      }
      await expect(
        d.start({ tenant: "tn_00000000000000000000000000" as TenantId }, { graceS: 3600 }),
      ).rejects.toBeInstanceOf(TenantDeletionError);
      await expect(d.start({ user: "nobody" }, { graceS: 3600 })).rejects.toMatchObject({
        code: "not_found",
      });
      await expect(d.start({ tenant: a.tenant }, { graceS: 1814401 })).rejects.toBeInstanceOf(
        RangeError,
      );
    },
    T,
  );
});

describe("a tenant whose database is gone, marked by an import whose process ended", () => {
  it(
    "is refused as missing, then started with the operator's word, the mark kept for after a withdrawal; a holder alive: busy",
    async () => {
      const a = await account();
      const d = deletions();
      const mark = () =>
        control
          .read((tx) =>
            tx.query<{ import_holder: string | null }>(
              "SELECT import_holder FROM tenants WHERE id = $1",
              [a.tenant],
            ),
          )
          .then((r) => r.rows[0]?.import_holder);
      await control.write((tx) =>
        tx.query("UPDATE tenants SET import_holder = 'im_gone' WHERE id = $1", [a.tenant]),
      );
      missing.add(dbOf(a.entry));
      try {
        await expect(d.start({ tenant: a.tenant }, { graceS: 3600 })).rejects.toMatchObject({
          code: "refused",
          why: "database_missing",
        });
        heldNow.add(a.tenant);
        await expect(
          d.start({ tenant: a.tenant }, { graceS: 3600, databaseMissing: true }),
        ).rejects.toMatchObject({ code: "unavailable", why: "busy" });
        heldNow.delete(a.tenant);
        const s = await d.start({ tenant: a.tenant }, { graceS: 3600, databaseMissing: true });
        if (s.kind === "no_tenant") throw new Error("a tenant");
        expect(await rowOf(a.tenant)).toMatchObject({ state: "deleting" });
        expect(await mark()).toBe("im_gone");
        await d.withdraw(s.deletion);
        expect(await rowOf(a.tenant)).toMatchObject({ state: "active" });
        expect(await mark()).toBe("im_gone");
        const again = await d.start({ tenant: a.tenant }, { graceS: 0, databaseMissing: true });
        if (again.kind === "no_tenant") throw new Error("a tenant");
        expect(await d.carryOut(a.tenant)).toMatchObject({ deletion: again.deletion });
      } finally {
        heldNow.delete(a.tenant);
        missing.delete(dbOf(a.entry));
      }
    },
    T,
  );
});

describe("the list of deletions", () => {
  it(
    "has every one in its grace period, being carried out or unconfirmed, with its reason; none withdrawn or done",
    async () => {
      const cell: Cell = { dropped: [], residues: 0 };
      const d = deletions(cell);
      const begin = async (graceS: number) => {
        const a = await account();
        const s = await d.start({ tenant: a.tenant }, { graceS });
        if (s.kind === "no_tenant") throw new Error("a tenant");
        return { a, s };
      };
      const waiting = await begin(3600);
      const withdrawn = await begin(3600);
      await d.withdraw(withdrawn.s.deletion);
      const done = await begin(0);
      await d.carryOut(done.a.tenant);
      cell.elsewhere = "drop";
      const purging = await begin(0);
      await d.carryOut(purging.a.tenant);
      const lost = await begin(0);
      await setFreeze(lost.a.entry, undefined);
      await d.carryOut(lost.a.tenant);
      const mine = [waiting, withdrawn, done, purging, lost].map((x) => x.a.tenant);
      const listed = (await d.list()).filter((x) => mine.includes(x.tenant));
      const as = (x: typeof waiting, state: string) => ({
        state,
        deletion: x.s.deletion,
        tenant: x.a.tenant,
        startedAt: expect.any(String),
        dueAt: x.s.dueAt,
        overdue: false,
      });
      expect(listed).toEqual([
        { ...as(purging, "purging"), waiting: "other_server" },
        { ...as(lost, "unconfirmed"), reason: "freeze_missing" },
        as(waiting, "deleting"),
      ]);
    },
    T,
  );
});

describe("a deletion due whose server cannot be known at ①", () => {
  it(
    "says why, on the row and once a day in the log, still to be withdrawn; goes on once it can be, and leaves nothing of it",
    async () => {
      for (const open of [true, false]) {
        const cell: Cell = { dropped: [], residues: 0 };
        const d = deletions(cell);
        const begin = async () => {
          const a = await account();
          const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
          if (s.kind === "no_tenant") throw new Error("a tenant");
          return { a, deletion: s.deletion };
        };
        const [one, two] = [await begin(), await begin()];
        const waits = async (x: typeof one) =>
          (
            await control.read((tx) =>
              tx.query<{ w: string | null }>(
                "SELECT deletion_waiting AS w FROM tenants WHERE id = $1",
                [x.a.tenant],
              ),
            )
          ).rows[0]?.w;
        // Its storage open there, or no database of that name.
        if (!open) for (const x of [one, two]) missing.add(dbOf(x.a.entry));
        try {
          const told: ScanEvent[] = [];
          for (const why of ["other_server", "identity_unreadable"] as const) {
            cell.unknown = why;
            for (const x of [one, two]) {
              expect(await d.carryOut(x.a.tenant), why).toBe("retry");
              expect(await d.status(x.deletion), why).toMatchObject({
                state: "deleting",
                waiting: why,
              });
            }
          }
          for (let i = 0; i < 2; i++)
            await d.scan(
              (e) => {
                if (e.tenant === one.a.tenant) told.push(e);
              },
              () => {},
            );
          expect(told).toEqual([
            {
              kind: "waiting",
              tenant: one.a.tenant,
              deletion: one.deletion,
              why: "identity_unreadable",
            },
          ]);
          // Another reason within the day is told too, each once.
          cell.unknown = "other_server";
          for (let i = 0; i < 3; i++) {
            if (i === 2) cell.unknown = "identity_unreadable";
            await d.scan(
              (e) => {
                if (e.tenant === one.a.tenant) told.push(e);
              },
              () => {},
            );
          }
          expect(told.map((e) => e.kind === "waiting" && e.why)).toEqual([
            "identity_unreadable",
            "other_server",
          ]);
        } finally {
          for (const x of [one, two]) missing.delete(dbOf(x.a.entry));
          delete cell.unknown;
        }
        expect(await d.withdraw(two.deletion)).toMatchObject({ kind: "withdrawn" });
        expect(await waits(two)).toBeNull();
        cell.dropFails = Object.assign(new Error("in use"), { sqlState: "55006" });
        expect(await d.carryOut(one.a.tenant)).toBe("retry");
        expect(await d.status(one.deletion)).toMatchObject({ state: "purging" });
        expect(await waits(one)).toBeNull();
        delete cell.dropFails;
        expect(await d.carryOut(one.a.tenant)).toMatchObject({ residue: "done" });
      }
    },
    T,
  );

  it(
    "not due yet: nothing said",
    async () => {
      const a = await account();
      const d = deletions({ dropped: [], residues: 0, unknown: "other_server" });
      const s = await d.start({ tenant: a.tenant }, { graceS: 3600 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      missing.add(dbOf(a.entry));
      try {
        await d.carryOut(a.tenant);
        expect(await d.status(s.deletion)).not.toHaveProperty("waiting");
      } finally {
        missing.delete(dbOf(a.entry));
      }
    },
    T,
  );
});

describe("a deletion past ① whose cell is on another server", () => {
  const waiting = async (declared = false) => {
    const a = await account();
    const cell: Cell = { dropped: [], residues: 0, elsewhere: "drop" };
    const d = deletions(cell);
    const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
    if (s.kind === "no_tenant") throw new Error("a tenant");
    expect(await d.carryOut(a.tenant)).toBe("retry");
    const again = (databaseMissing: boolean) =>
      d.start({ tenant: a.tenant }, { graceS: 0, databaseMissing });
    if (declared) expect(await again(true)).toMatchObject({ kind: "declared" });
    const row = async () =>
      (
        await control.read((tx) =>
          tx.query<Record<string, unknown>>("SELECT * FROM tenants WHERE id = $1", [a.tenant]),
        )
      ).rows[0];
    /** From here on the databases are where the cell is, on the server given each step. */
    const reachable = () => {
      delete cell.elsewhere;
    };
    return { a, cell, d, deletion: s.deletion, again, row, reachable };
  };

  it(
    "ends once the operator declares that server gone and none is on the one in use, the receipt saying so, nothing dropped or cleaned",
    async () => {
      const { a, cell, d, deletion, again } = await waiting();
      cell.here = { names: [] };
      expect(await again(false)).toMatchObject({ kind: "in_progress", deletion });
      expect(await d.carryOut(a.tenant)).toBe("retry");
      expect(await again(true)).toMatchObject({ kind: "declared", deletion });
      expect(await d.status(deletion)).toMatchObject({ waiting: "other_server", declared: "gone" });
      expect(await d.carryOut(a.tenant)).toMatchObject({ residue: "not_run", declared: "gone" });
      expect(await d.status(deletion)).toMatchObject({
        state: "completed",
        residue: "not_run",
        declared: "gone",
      });
      expect(cell).toMatchObject({ dropped: [], residues: 0 });
      expect(await rowOf(a.tenant)).toBeUndefined();
    },
    T,
  );

  it(
    "the server in use out of reach at the look, or not known: not completed; logged as waiting",
    async () => {
      const { a, cell, d, deletion } = await waiting(true);
      cell.here = Object.assign(new Error("refused"), { code: "connection_failed" });
      expect(await d.carryOut(a.tenant)).toBe("retry");
      expect(await d.status(deletion)).toMatchObject({ state: "purging", declared: "gone" });
      cell.here = "identity_unreadable";
      expect(await d.carryOut(a.tenant)).toBe("retry");
      expect(await d.status(deletion)).toMatchObject({
        waiting: "identity_unreadable",
        declared: "gone",
      });
      cell.here = "same";
      expect(await d.carryOut(a.tenant)).toBe("retry");
      cell.here = "not_in_use";
      expect(await d.carryOut(a.tenant)).toBe("not_in_use");
      expect(await d.status(deletion)).toMatchObject({ state: "purging", declared: "gone" });
      // The tenant's own database refused for another reason than being out of reach.
      cell.here = {};
      cell.storeOn = "identity_unreadable";
      expect(await d.carryOut(a.tenant)).toBe("retry");
      expect(await d.status(deletion)).toMatchObject({ waiting: "identity_unreadable" });
      expect(cell).toMatchObject({ dropped: [], residues: 0 });
      cell.here = { names: [] };
      expect(await d.carryOut(a.tenant)).toMatchObject({ declared: "gone" });
    },
    T,
  );

  it(
    "the copy that moved along: its server on the row first, then dropped there, also after a stop between the two",
    async () => {
      const { a, cell, d, deletion, row } = await waiting(true);
      cell.here = {};
      cell.asked = [];
      expect(await d.carryOut(a.tenant)).toBe("retry");
      // Each drop is given the server to compare with: the former one, then the one in use.
      expect(cell.asked).toEqual([SERVER, OTHER]);
      expect(await row()).toMatchObject({
        state: "purging",
        deletion_server: OTHER,
        deletion_declared: "moved",
      });
      // Taken up again there: no second look, and compared with that one from now on.
      cell.here = new Error("looked again");
      delete cell.elsewhere;
      cell.asked = [];
      expect(await d.carryOut(a.tenant)).toMatchObject({ residue: "done", declared: "moved" });
      expect(cell.asked).toEqual([OTHER, OTHER]);
      expect(cell).toMatchObject({ dropped: [dbOf(a.entry)], residues: 1 });
      expect(await d.status(deletion)).toMatchObject({
        state: "completed",
        residue: "done",
        declared: "moved",
      });
    },
    T,
  );

  it(
    "databases of the name that are not known to be this deletion's: none dropped, waiting for the operator; gone by hand, completed",
    async () => {
      const { a, cell, d, deletion } = await waiting(true);
      const own = dbOf(a.entry);
      const left = async (what: string) => {
        expect(await d.carryOut(a.tenant), what).toBe("retry");
        expect(await d.status(deletion), what).toMatchObject({
          state: "purging",
          waiting: "databases_unrecognized",
          declared: "gone",
        });
      };
      const tenantId = async (v: string) => {
        const s = await backend.open(a.entry.ref, {});
        await s.write((tx) =>
          tx.query("UPDATE meta SET value = $2 WHERE key = $1", [META_KEYS.tenantId, v]),
        );
        await s.close();
      };
      cell.here = { names: [`${own}_reconcile`] };
      await left("a scratch one only");
      cell.here = { names: [own, `${own}_other`], beyond: [`${own}_other`] };
      await left("one the drop does not name");
      cell.here = {};
      await setFreeze(a.entry, undefined);
      await left("no freeze");
      await setFreeze(a.entry, "td_another");
      await left("another deletion's");
      await setFreeze(a.entry, deletion);
      await tenantId("tn_another");
      await left("another tenant's");
      await tenantId(a.tenant);
      expect(cell).toMatchObject({ dropped: [], residues: 0 });
      cell.here = { names: [] };
      expect(await d.carryOut(a.tenant)).toMatchObject({ declared: "gone" });
    },
    T,
  );

  it(
    "declared while a round is under way: kept, for the next one",
    async () => {
      const { a, cell, d, deletion, again } = await waiting();
      // The round has read the row; the word is given before it says why it waits.
      cell.onDrop = async () => {
        delete cell.onDrop;
        expect(await again(true)).toMatchObject({ kind: "declared" });
      };
      expect(await d.carryOut(a.tenant)).toBe("retry");
      expect(await d.status(deletion)).toMatchObject({ waiting: "other_server", declared: "gone" });
      expect(await d.carryOut(a.tenant)).toMatchObject({ declared: "gone" });
    },
    T,
  );

  it(
    "declared gone, and the cell on that server after all: dropped there as any other, the word void, also for the instance's step on another one",
    async () => {
      const { a, cell, d, deletion, reachable } = await waiting(true);
      cell.elsewhere = "residue";
      // Only where the deployment is: else the word stands, and nothing is done.
      cell.notInUse = true;
      expect(await d.carryOut(a.tenant)).toBe("not_in_use");
      expect(await d.status(deletion)).toMatchObject({ waiting: "other_server", declared: "gone" });
      expect(cell).toMatchObject({ dropped: [], residues: 0 });
      cell.notInUse = false;
      expect(await d.carryOut(a.tenant)).toBe("retry");
      const s = await d.status(deletion);
      expect(s).toMatchObject({ state: "purging", waiting: "other_server" });
      expect(s).not.toHaveProperty("declared");
      reachable();
      const done = await d.carryOut(a.tenant);
      expect(done).toMatchObject({ residue: "done" });
      expect(done).not.toHaveProperty("declared");
      expect(await d.status(deletion)).not.toHaveProperty("declared");
    },
    T,
  );

  it(
    "found by another process on the server it uses, while this one found none on its own: not completed",
    async () => {
      const { a, cell, d, deletion } = await waiting(true);
      cell.here = { names: [] };
      cell.onLook = async () => {
        delete cell.onLook;
        await control.write((tx) =>
          tx.query(
            "UPDATE tenants SET deletion_server = $2, deletion_declared = 'moved', deletion_waiting = NULL WHERE id = $1",
            [a.tenant, OTHER],
          ),
        );
      };
      expect(await d.carryOut(a.tenant)).toBe("retry");
      expect(await d.status(deletion)).toMatchObject({ state: "purging", declared: "moved" });
    },
    T,
  );

  it(
    "the word void, or the databases found on another server, by another process meanwhile: not completed on what this one saw",
    async () => {
      const { a, cell, d, deletion, reachable } = await waiting(true);
      const set = (sql: string, ...params: string[]) =>
        control.write((tx) =>
          tx.query(`UPDATE tenants SET ${sql} WHERE id = $1`, [a.tenant, ...params]),
        );
      // None here; the other process is on the former server again, which voids the word.
      cell.here = { names: [] };
      cell.onLook = () => set("deletion_declared = NULL");
      expect(await d.carryOut(a.tenant)).toBe("retry");
      expect(await d.status(deletion)).toMatchObject({ state: "purging" });
      // The copy found here; the row names another server by then, the word standing.
      await set("deletion_declared = 'gone'");
      cell.here = {};
      cell.onLook = () => set("deletion_server = $2", "system_identifier:7003");
      expect(await d.carryOut(a.tenant)).toBe("retry");
      expect(await d.status(deletion)).toMatchObject({ declared: "gone" });
      await set("deletion_server = $2", SERVER);
      delete cell.onLook;
      // Dropped on the former server; the other process found the copy that moved along.
      reachable();
      cell.onDrop = () => set("deletion_server = $2, deletion_declared = 'moved'", OTHER);
      expect(await d.carryOut(a.tenant)).toBe("retry");
      expect(await d.status(deletion)).toMatchObject({ state: "purging", declared: "moved" });
    },
    T,
  );

  it(
    "is not declared while it waits for something else",
    async () => {
      const a = await account();
      const cell: Cell = { dropped: [], residues: 0 };
      cell.dropFails = Object.assign(new Error("in use"), { sqlState: "55006" });
      const d = deletions(cell);
      const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      const word = () => d.start({ tenant: a.tenant }, { graceS: 0, databaseMissing: true });
      expect(await d.preview({ tenant: a.tenant }, { graceS: 0 })).toMatchObject({
        inProgress: { declarable: false },
      });
      expect(await word()).toMatchObject({ kind: "in_progress" });
      expect(await d.carryOut(a.tenant)).toBe("retry");
      expect(await word()).toMatchObject({ kind: "in_progress" });
      expect(await d.preview({ tenant: a.tenant }, { graceS: 0 })).toMatchObject({
        inProgress: { declarable: false },
      });
      const status = await d.status(s.deletion);
      expect(status).not.toHaveProperty("waiting");
      expect(status).not.toHaveProperty("declared");
    },
    T,
  );
});

describe("what happens while a start opens the storage", () => {
  it(
    "another process's start, the storage then out of reach: the deletion in progress, as it is",
    async () => {
      const a = await account();
      const db = oneTransaction(control);
      const other = deletions();
      let begun: string | undefined;
      const d = deletions(undefined, {
        read: async (fn) => {
          const r = await db.read(fn);
          if (begun === undefined) {
            const s = await other.start({ tenant: a.tenant }, { graceS: 3600 });
            if (s.kind === "no_tenant") throw new Error("a tenant");
            begun = s.deletion;
            unreachable.add(dbOf(a.entry));
          }
          return r;
        },
        write: db.write,
      });
      try {
        expect(await d.start({ tenant: a.tenant }, { graceS: 3600 })).toMatchObject({
          kind: "in_progress",
          deletion: begun,
        });
      } finally {
        unreachable.delete(dbOf(a.entry));
      }
    },
    T,
  );

  it(
    "another import's mark, in place of the dead one's it read: busy, nothing done",
    async () => {
      const a = await account();
      const mark = (id: string) =>
        control.write((tx) =>
          tx.query("UPDATE tenants SET import_holder = $2 WHERE id = $1", [a.tenant, id]),
        );
      await mark("im_gone");
      missing.add(dbOf(a.entry));
      const db = oneTransaction(control);
      try {
        await expect(
          deletions(undefined, {
            read: db.read,
            // Before the row is locked.
            write: async (fn) => {
              await mark("im_other");
              return db.write(fn);
            },
          }).start({ tenant: a.tenant }, { graceS: 3600, databaseMissing: true }),
        ).rejects.toMatchObject({ code: "unavailable", why: "busy" });
        expect(await rowOf(a.tenant)).toMatchObject({ state: "active", deletion: null });
      } finally {
        missing.delete(dbOf(a.entry));
      }
    },
    T,
  );

  it(
    "the tenant's connection lost before the freeze is written: out of reach, nothing done; started again",
    async () => {
      const a = await account();
      lost.add(dbOf(a.entry));
      const d = deletions();
      try {
        await expect(d.start({ tenant: a.tenant }, { graceS: 3600 })).rejects.toMatchObject({
          code: "unavailable",
          why: "unreachable",
        });
      } finally {
        lost.delete(dbOf(a.entry));
      }
      expect(await rowOf(a.tenant)).toMatchObject({ state: "active", deletion: null });
      expect(await d.start({ tenant: a.tenant }, { graceS: 3600 })).toMatchObject({
        kind: "started",
      });
    },
    T,
  );
});

describe("the storage a start freezes", () => {
  it(
    "is opened with no transaction of the control database open",
    async () => {
      const a = await account();
      const db = oneTransaction(control);
      const during: number[] = [];
      onOpen = (name) => {
        if (name === dbOf(a.entry)) during.push(db.open());
      };
      try {
        expect(
          await deletions(undefined, db).start({ tenant: a.tenant }, { graceS: 3600 }),
        ).toMatchObject({ kind: "started" });
      } finally {
        onOpen = () => {};
      }
      expect(during).toEqual([0]);
    },
    T,
  );

  it(
    "is the one the row names under its lock, when an import's swap named another meanwhile",
    async () => {
      const a = await account();
      const b = await account();
      const db = oneTransaction(control);
      let swapped = false;
      onOpen = () => {
        swapped = true;
      };
      const before = dbOf(a.entry);
      try {
        const s = await deletions(undefined, {
          read: (fn) => db.read(fn),
          // The storage opened, the row not yet locked: the directory names another database.
          write: async (fn) => {
            expect(swapped).toBe(true);
            await control.write((tx) =>
              tx.query("UPDATE tenants SET database = $2 WHERE id = $1", [a.tenant, `${before}_x`]),
            );
            redirect.set(`${before}_x`, dbOf(b.entry));
            return db.write(fn);
          },
        }).start({ tenant: a.tenant }, { graceS: 3600 });
        if (s.kind === "no_tenant") throw new Error("a tenant");
        expect(await freezeOf(a.entry)).toBeUndefined();
        expect(await freezeOf(b.entry)).toBe(s.deletion);
      } finally {
        onOpen = () => {};
        redirect.clear();
      }
    },
    T,
  );
});

describe("carrying it out", () => {
  it(
    "leaves one not due; carries a due one through ① to ④, the account gone with it",
    async () => {
      const a = await account();
      const cell: Cell = { dropped: [], residues: 0 };
      const d = deletions(cell);
      const later = await d.start({ tenant: a.tenant }, { graceS: 3600 });
      if (later.kind === "no_tenant") throw new Error("a tenant");
      expect(await d.carryOut(a.tenant)).toBe("not_due");
      await d.withdraw(later.deletion);

      const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      const r = await d.carryOut(a.tenant);
      expect(r).toEqual({
        residue: "done",
        noMeta: false,
        prior: "active",
        cell: CELL,
        deletion: s.deletion,
      });
      expect(cell.dropped).toEqual([dbOf(a.entry)]);
      expect(cell.residues).toBe(1);
      expect(await rowOf(a.tenant)).toBeUndefined();
      expect(await accountThere(a.name)).toBe(false);
      expect(await d.status(s.deletion)).toMatchObject({ state: "completed", residue: "done" });
      expect(await d.status(a.tenant)).toMatchObject({ state: "completed" });
      await expect(d.withdraw(s.deletion)).rejects.toMatchObject({ why: "completed" });
      await expect(d.start({ tenant: a.tenant }, { graceS: 0 })).rejects.toMatchObject({
        code: "refused",
        why: "deleted",
      });
    },
    T,
  );

  it.each(["made by this version", "upgraded from format 5"])(
    "the receipt alone tells how the storage was at the start: there, not there, or not made yet; the control database %s",
    async (made) => {
      const shared = { control, cp, accounts };
      control = await testBackend().open(
        { kind: "pglite", dir: join(root, `control-${made.replaceAll(" ", "-")}`) },
        { create: true },
      );
      try {
        cp = await initControlPlane(control);
        accounts = await initLocalAccounts(control);
        if (made !== "made by this version") {
          await control.write((tx) => tx.exec(AS_CONTROL_FORMAT_5));
          await upgradeTables(control, [CONTROL_TABLES]);
        }
        const cell: Cell = { dropped: [], residues: 0 };
        const d = deletions(cell);
        const there = await account();
        const gone = await account();
        const unmade = await account();
        missing.add(dbOf(gone.entry)).add(dbOf(unmade.entry));
        await control.write((tx) =>
          tx.query("UPDATE tenants SET state = 'creating' WHERE id = $1", [unmade.tenant]),
        );
        const start = async (tenant: TenantId, databaseMissing = false) => {
          const s = await d.start({ tenant }, { graceS: 0, databaseMissing });
          if (s.kind === "no_tenant") throw new Error("a tenant");
          return s.deletion;
        };
        const one = await start(there.tenant);
        const two = await start(gone.tenant, true);
        const three = await start(unmade.tenant);
        // While in progress, on the row.
        const flags = new Map((await d.list()).map((x) => [x.deletion, x.noMeta]));
        expect([one, two, three].map((x) => flags.get(x))).toEqual([undefined, true, true]);
        expect((await d.status(one)) as object).not.toHaveProperty("noMeta");
        expect(await d.status(two)).toMatchObject({ state: "deleting", noMeta: true });

        const [had, lost, never] = [
          { noMeta: false, prior: "active" },
          { noMeta: true, prior: "active" },
          { noMeta: true, prior: "creating" },
        ];
        expect(await d.carryOut(there.tenant)).toMatchObject(had);
        expect(await d.carryOut(gone.tenant)).toMatchObject(lost);
        expect(await d.carryOut(unmade.tenant)).toMatchObject(never);
        for (const a of [there, gone, unmade]) {
          expect(await rowOf(a.tenant)).toBeUndefined();
          expect(await accountThere(a.name)).toBe(false);
        }
        // Nothing else is left to ask.
        const receipt = async (of: string) => {
          const { deletion, tenant, startedAt, completedAt, ...rest } = (await d.status(
            of,
          )) as unknown as Record<string, unknown>;
          return rest;
        };
        for (const [ids, storage] of [
          [[one, there.tenant], had],
          [[two, gone.tenant], lost],
          [[three, unmade.tenant], never],
        ] as const)
          for (const of of ids)
            expect(await receipt(of)).toEqual({ state: "completed", residue: "done", ...storage });
        // A record that does not say has nothing made up for it.
        await control.write((tx) =>
          tx.query("UPDATE deleted_tenants SET no_meta = NULL, prior = NULL WHERE deletion = $1", [
            one,
          ]),
        );
        expect(await receipt(one)).toEqual({ state: "completed", residue: "done" });
      } finally {
        missing.clear();
        await control.close();
        ({ control, cp, accounts } = shared);
      }
    },
    T,
  );

  it(
    "records what the instance's step lacked",
    async () => {
      const a = await account();
      const d = deletions({ dropped: [], residues: 0, residue: { missing: ["wal_recycle"] } });
      const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      expect(await d.carryOut(a.tenant)).toMatchObject({ residue: ["wal_recycle"] });
      expect(await d.status(s.deletion)).toMatchObject({ residue: ["wal_recycle"] });
    },
    T,
  );

  it(
    "takes the invitations it sent and its user's name with it, and the person out of those accepted elsewhere",
    async () => {
      const [gone, other, bare] = [await account(), await account(), await account()];
      const user = gone.entry.owner;
      const invite = (
        id: string,
        tenant: string,
        by: string | null,
        status: string,
        result: string | null = null,
        written: string | null = null,
      ) =>
        control.write((tx) =>
          tx.query(
            `INSERT INTO invitations (id, tenant, kind, token_hash, sent_by, created_at, expires_at, artifact,
               accepted_by, account_name, status, result_id, written_at)
             VALUES ($1, $2, 'artifact', $1, 'u_x', 'a', 'b', 'ar_x', $3, $4, $5, $6, $7)`,
            [id, tenant, by, by === null ? null : "someone", status, result, written],
          ),
        );
      await invite("in_sent", gone.tenant, other.entry.owner, "accepted");
      await invite("in_waiting", other.tenant, user, "accepted");
      await invite("in_stalled", other.tenant, user, "used", "r1");
      await invite("in_used", other.tenant, user, "used", "r2", "t");
      await invite("in_theirs", other.tenant, bare.entry.owner, "accepted");
      await invite("in_open", other.tenant, null, "sent");
      for (const a of [gone, other]) {
        await control.write((tx) =>
          tx.query("INSERT INTO principal_names (tenant, principal, name) VALUES ($1, $2, $3)", [
            a.tenant,
            a.entry.owner,
            a.name,
          ]),
        );
      }
      const left = async (tenant: string) =>
        (
          await control.read((tx) =>
            tx.query<Record<string, unknown>>(
              "SELECT id, status, accepted_by, account_name, end_result FROM invitations WHERE tenant = $1 ORDER BY id",
              [tenant],
            ),
          )
        ).rows.map((r) => [
          r["id"],
          r["status"],
          r["accepted_by"],
          r["account_name"],
          r["end_result"],
        ]);

      const d = deletions();
      await d.start({ tenant: gone.tenant }, { graceS: 0 });
      expect(await d.carryOut(gone.tenant)).toMatchObject({ residue: "done" });
      expect(await left(gone.tenant)).toEqual([]);
      expect(await left(other.tenant)).toEqual([
        ["in_open", "sent", null, null, false],
        // Its result may be in the other tenant already: marked, for the scan to end it there.
        ["in_stalled", "withdrawn", null, null, true],
        ["in_theirs", "accepted", bare.entry.owner, "someone", false],
        ["in_used", "used", null, null, false],
        ["in_waiting", "withdrawn", null, null, false],
      ]);
      const names = await control.read((tx) =>
        tx.query("SELECT tenant FROM principal_names ORDER BY tenant"),
      );
      expect(names.rows).toEqual([{ tenant: other.tenant }]);

      // An account with no directory row: done where its deletion starts.
      await control.write((tx) => tx.query("DELETE FROM tenants WHERE id = $1", [bare.tenant]));
      await d.start({ user: bare.name }, { graceS: 0 });
      expect(await accountThere(bare.name)).toBe(false);
      expect((await left(other.tenant)).find((r) => r[0] === "in_theirs")).toEqual([
        "in_theirs",
        "withdrawn",
        null,
        null,
        false,
      ]);
    },
    T,
  );

  it(
    "takes out of the index of shares what it shares and what is shared with its user, once its grace period is over",
    async () => {
      const [gone, other, bare] = [await account(), await account(), await account()];
      const share = (id: string, from: string, to: string) =>
        control.write((tx) =>
          tx.query(
            `INSERT INTO artifact_share_index
               (share, user_id, account_name, tenant, artifact, viewer, restore_count, created_at)
             VALUES ($1, $2, 'someone', $3, 'ar_x', 'v', 0, 'a')`,
            [id, to, from],
          ),
        );
      await share("sh_1", gone.tenant, other.entry.owner);
      await share("sh_2", other.tenant, gone.entry.owner);
      await share("sh_3", other.tenant, bare.entry.owner);
      await share("sh_4", other.tenant, "u_else");
      const left = async () =>
        (
          await control.read((tx) =>
            tx.query<{ share: string }>("SELECT share FROM artifact_share_index ORDER BY share"),
          )
        ).rows.map((r) => r.share);

      const d = deletions();
      await d.start({ tenant: gone.tenant }, { graceS: 3600 });
      expect(await left()).toEqual(["sh_1", "sh_2", "sh_3", "sh_4"]);
      expect(await d.carryOut(gone.tenant)).toBe("not_due");
      await control.write((tx) =>
        tx.query("UPDATE tenants SET deletion_due_at = deletion_started_at WHERE id = $1", [
          gone.tenant,
        ]),
      );
      expect(await d.carryOut(gone.tenant)).toMatchObject({ residue: "done" });
      expect(await left()).toEqual(["sh_3", "sh_4"]);

      // An account with no directory row: done where its deletion starts.
      await control.write((tx) => tx.query("DELETE FROM tenants WHERE id = $1", [bare.tenant]));
      await d.start({ user: bare.name }, { graceS: 0 });
      expect(await accountThere(bare.name)).toBe(false);
      expect(await left()).toEqual(["sh_4"]);
    },
    T,
  );

  it(
    "does not carry out a deletion whose freeze the tenant database lost: unconfirmed",
    async () => {
      const a = await account();
      const d = deletions();
      const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      // The control database put back over a withdrawal: the tenant's meta no longer says so.
      await setFreeze(a.entry, undefined);
      expect(await d.carryOut(a.tenant)).toBe("unconfirmed");
      expect(await rowOf(a.tenant)).toMatchObject({
        state: "unconfirmed",
        deletion_unconfirmed: "freeze_missing",
      });
      const e = await cp.tenant(a.tenant);
      expect(e !== undefined && isFrozen(e)).toBe(false);
      expect(await accountThere(a.name)).toBe(true);
      // Told from the second scan that still finds it, not the first.
      const told: ScanEvent[] = [];
      await d.scan(
        (x) => told.push(x),
        () => {},
      );
      expect(told.filter((x) => x.kind === "unconfirmed" && x.tenant === a.tenant)).toEqual([]);
      await d.scan(
        (x) => told.push(x),
        () => {},
      );
      expect(told).toContainEqual({
        kind: "unconfirmed",
        tenant: a.tenant,
        deletion: s.deletion,
        why: "freeze_missing",
      });
      // Started again: replaces it.
      const again = await d.start({ tenant: a.tenant }, { graceS: 3600 });
      expect(again).toMatchObject({ kind: "started", replaced: s.deletion });
    },
    T,
  );

  it(
    "marks a deletion whose database went missing unconfirmed, not carried out",
    async () => {
      const a = await account();
      const d = deletions();
      const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      missing.add(dbOf(a.entry));
      try {
        expect(await d.carryOut(a.tenant)).toBe("unconfirmed");
        expect(await rowOf(a.tenant)).toMatchObject({ deletion_unconfirmed: "database_missing" });
      } finally {
        missing.delete(dbOf(a.entry));
      }
    },
    T,
  );

  it(
    "the control database put back into a grace period since withdrawn, started again or not: left unconfirmed when due, nothing dropped",
    async () => {
      for (const again of [false, true]) {
        const a = await account();
        const cell: Cell = { dropped: [], residues: 0 };
        const d = deletions(cell);
        const first = await d.start({ tenant: a.tenant }, { graceS: 0 });
        if (first.kind === "no_tenant") throw new Error("a tenant");
        const backup = (
          await control.read((tx) =>
            tx.query<Record<string, string | boolean | null>>(
              "SELECT * FROM tenants WHERE id = $1",
              [a.tenant],
            ),
          )
        ).rows[0] as Record<string, string | boolean | null>;
        await d.withdraw(first.deletion);
        const second = again ? await d.start({ tenant: a.tenant }, { graceS: 3600 }) : undefined;
        if (second?.kind === "no_tenant") throw new Error("a tenant");
        expect(second?.deletion).not.toBe(first.deletion);
        // The tenant's own freeze is as it was left: none, or the second deletion's.
        expect(await freezeOf(a.entry)).toBe(second?.deletion);

        const columns = Object.keys(backup).filter((c) => c !== "id");
        await control.write((tx) =>
          tx.query(
            `UPDATE tenants SET ${columns.map((c, i) => `"${c}" = $${i + 2}`).join(", ")} WHERE id = $1`,
            [a.tenant, ...columns.map((c) => backup[c] ?? null)],
          ),
        );
        expect(await rowOf(a.tenant)).toMatchObject({
          state: "deleting",
          deletion: first.deletion,
        });

        await d.scan(
          () => {},
          (_, f) => {
            throw f;
          },
        );
        expect(await rowOf(a.tenant), `again: ${again}`).toEqual({
          state: "unconfirmed",
          deletion: first.deletion,
          deletion_unconfirmed: "freeze_missing",
        });
        expect(cell.dropped).toEqual([]);
        expect(await freezeOf(a.entry)).toBe(second?.deletion);
      }
    },
    T,
  );

  it(
    "a database not there at the first look, there under the row's lock: judged by the second, carried out",
    async () => {
      const a = await account();
      const cell: Cell = { dropped: [], residues: 0 };
      const d = deletions(cell);
      const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      const database = dbOf(a.entry);
      missing.add(database);
      let looks = 0;
      onOpen = (db) => {
        if (db === database && ++looks === 2) missing.delete(database);
      };
      try {
        expect(await d.carryOut(a.tenant)).not.toBe("unconfirmed");
        expect(looks).toBeGreaterThanOrEqual(2);
        expect(cell.dropped).toEqual([database]);
      } finally {
        onOpen = () => {};
        missing.delete(database);
      }
    },
    T,
  );

  it(
    "on another server than the one ① recorded, at the drop or at the instance's step, stays at ③ and says so; goes on when it is that one again",
    async () => {
      for (const at of ["drop", "residue"] as const) {
        const a = await account();
        const cell: Cell = { dropped: [], residues: 0, elsewhere: at, asked: [] };
        const d = deletions(cell);
        const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
        if (s.kind === "no_tenant") throw new Error("a tenant");
        expect(await d.carryOut(a.tenant), at).toBe("retry");
        expect(await rowOf(a.tenant), at).toMatchObject({ state: "purging", deletion: s.deletion });
        expect(cell.residues, at).toBe(0);
        const waits = { state: "purging", waiting: "other_server" };
        expect(await d.status(s.deletion), at).toMatchObject(waits);
        expect(
          (await d.list()).find((x) => x.tenant === a.tenant),
          at,
        ).toMatchObject(waits);
        // Told once a day, by ID only.
        const told: ScanEvent[] = [];
        for (let i = 0; i < 2; i++)
          await d.scan(
            (e) => {
              if (e.tenant === a.tenant) told.push(e);
            },
            () => {},
          );
        expect(told, at).toEqual([
          { kind: "waiting", tenant: a.tenant, deletion: s.deletion, why: "other_server" },
        ]);
        delete cell.elsewhere;
        // Theirs again, and still connected to: no longer waiting for that.
        cell.dropFails = Object.assign(new Error("in use"), { sqlState: "55006" });
        expect(await d.carryOut(a.tenant), at).toBe("retry");
        expect(await d.status(s.deletion), at).not.toHaveProperty("waiting");
        delete cell.dropFails;
        expect(await d.carryOut(a.tenant), at).toMatchObject({ residue: "done" });
        expect(new Set(cell.asked), at).toEqual(new Set([SERVER]));
        expect(await d.status(s.deletion), at).toMatchObject({ state: "completed" });
      }
    },
    T,
  );

  it(
    "a withdrawal that read the row before the deletion was done says so, not that it was withdrawn",
    async () => {
      const a = await account();
      const other = deletions();
      const s = await other.start({ tenant: a.tenant }, { graceS: 0 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      const db = oneTransaction(control);
      let between = 0;
      const withdrawing = deletions(undefined, {
        read: async (fn) => {
          const r = await db.read(fn);
          if (between++ === 0)
            expect(await other.carryOut(a.tenant)).toMatchObject({ residue: "done" });
          return r;
        },
        write: db.write,
      });
      await expect(withdrawing.withdraw(s.deletion)).rejects.toMatchObject({
        code: "refused",
        why: "completed",
      });
    },
    T,
  );

  it(
    "deletes the owner's account and web logins of either kind of sign-in, whichever the deployment has now; an external account's end recorded",
    async () => {
      const ISSUER = "https://platform.example";
      const rows = (table: string, column: string, v: string) =>
        control
          .read((tx) => tx.query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [v]))
          .then((r) => r.rows.length);
      for (const now of ["local", "external"] as const) {
        for (const owner of ["local", "external"] as const) {
          const what = `${owner} account, ${now} sign-in`;
          const a = await account();
          const o = a.entry.owner;
          const subject = `acct_${a.name}`;
          await control.write(async (tx) => {
            if (owner === "local") {
              await tx.query(
                "INSERT INTO web_logins (id, cookie_hash, user_id, expires_at) VALUES ($1, $1, $2, $3)",
                [`l_${o}`, o, NOW],
              );
            } else {
              await tx.query("DELETE FROM accounts WHERE id = $1", [o]);
              await tx.query(
                "INSERT INTO external_users (issuer, subject, user_id, state) VALUES ($1, $2, $3, 'active')",
                [ISSUER, subject, o],
              );
              await tx.query(
                "INSERT INTO external_logins (id, cookie_hash, user_id, sid, expires_at) VALUES ($1, $1, $2, 'sid', $3)",
                [`l_${o}`, o, NOW],
              );
            }
            await tx.query(
              "INSERT INTO web_forms (hash, bound_to, expires_at) VALUES ($1, $2, $3)",
              [`f_${o}`, `l_${o} q`, NOW],
            );
          });
          const d = deletions(undefined, undefined, { kind: now });
          const s = await d.start(
            now === "external" && owner === "external"
              ? { subject, issuer: ISSUER }
              : { tenant: a.tenant },
            { graceS: 0 },
          );
          if (s.kind === "no_tenant") throw new Error("a tenant");
          expect(await d.carryOut(a.tenant), what).toMatchObject({ deletion: s.deletion });
          expect(await rows("accounts", "id", o), what).toBe(0);
          expect(await rows("web_logins", "user_id", o), what).toBe(0);
          expect(await rows("external_users", "user_id", o), what).toBe(0);
          expect(await rows("external_logins", "user_id", o), what).toBe(0);
          expect(await rows("web_forms", "hash", `f_${o}`), what).toBe(0);
          expect(await rows("external_ended", "value", subject), what).toBe(
            owner === "external" ? 1 : 0,
          );
        }
      }
    },
    T,
  );

  it(
    "a withdrawal that read the row before ① committed is refused under the row's lock, and the deletion goes on",
    async () => {
      const a = await account();
      // ① to ②, stopped at ③ by a connection still open.
      const cell: Cell = {
        dropped: [],
        residues: 0,
        dropFails: Object.assign(new Error("in use"), { sqlState: "55006" }),
      };
      const other = deletions(cell);
      const s = await other.start({ tenant: a.tenant }, { graceS: 0 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      const db = oneTransaction(control);
      let between = 0;
      const withdrawing = deletions(undefined, {
        // Right after the withdrawal's first read of the row, ahead of all it does with it.
        read: async (fn) => {
          const r = await db.read(fn);
          if (between++ === 0) expect(await other.carryOut(a.tenant)).toBe("retry");
          return r;
        },
        write: (fn) => db.write(fn),
      });
      await expect(withdrawing.withdraw(s.deletion)).rejects.toMatchObject({
        code: "refused",
        why: "purging",
      });
      expect(between).toBeGreaterThan(0);
      expect(await rowOf(a.tenant)).toMatchObject({ state: "purging", deletion: s.deletion });
      delete cell.dropFails;
      expect(await other.carryOut(a.tenant)).toMatchObject({ deletion: s.deletion });
    },
    T,
  );

  it(
    "waits, unlogged, on what is expected; logs any other error with its step and goes on",
    async () => {
      const a = await account();
      const b = await account();
      const cell: Cell = { dropped: [], residues: 0 };
      const d = deletions(cell);
      const sa = await d.start({ tenant: a.tenant }, { graceS: 0 });
      const sb = await d.start({ tenant: b.tenant }, { graceS: 0 });
      if (sa.kind === "no_tenant" || sb.kind === "no_tenant") throw new Error("tenants");

      // ③'s database still connected to (55006): expected, the next round does it.
      cell.dropFails = Object.assign(new Error("in use"), { sqlState: "55006" });
      const failed: DeletionStepFailed[] = [];
      // These two only: another case's deletion may have fallen due by now, on a slow machine.
      const mine = (t: TenantId) => t === a.tenant || t === b.tenant;
      const onFailed = (t: TenantId, f: DeletionStepFailed) => {
        if (mine(t)) failed.push(f);
      };
      await d.scan(() => {}, onFailed);
      expect(failed).toEqual([]);
      expect(await rowOf(a.tenant)).toMatchObject({ state: "purging" });

      // Anything else: logged with the step and the deletion, each tenant tried, none stopping the rest.
      cell.dropFails = Object.assign(new Error("disk full: /var/lib/…"), {
        code: "query_failed",
        sqlState: "53100",
      });
      await d.scan(() => {}, onFailed);
      expect(failed.map((f) => [f.deletion, f.step, errorKind(f.cause)])).toEqual(
        expect.arrayContaining([
          [sa.deletion, "drop", "query_failed"],
          [sb.deletion, "drop", "query_failed"],
        ]),
      );

      // Then it goes through; the scan reports each as deleted.
      cell.dropFails = undefined;
      const told: ScanEvent[] = [];
      await d.scan(
        (x) => told.push(x),
        () => {},
      );
      expect(
        told
          .filter((x) => x.kind === "deleted" && mine(x.tenant))
          .map((x) => x.tenant)
          .sort(),
      ).toEqual([a.tenant, b.tenant].sort());
    },
    T,
  );

  it(
    "deletes every row of the tenant in the control database, a revoked connection's state and a whole slot's register entry among them",
    async () => {
      const a = await account();
      const o = a.entry.owner;
      // What a revocation writes (03-deletion «Connection state»), and the rest a tenant may have:
      // the Artifact deletion register, a confirmation page token, the viewer's code and session.
      await cp.anchors.putPrincipals(a.tenant, [
        {
          principal: `ci_${"A".repeat(26)}`,
          state: "revoked",
          scopes: ["saveslot.read"],
        },
      ]);
      // The deletion register's entries, of both kinds: a privacy deletion's and a whole slot's.
      const entry = {
        deletion: `pi_${"1".repeat(16)}`,
        kind: "privacy",
        state: "pending",
        dueAt: NOW,
        confirmedSeq: 2,
        sources: [],
        positions: [],
      } as const;
      await cp.anchors.putDeletion(a.tenant, entry as never);
      await cp.anchors.putDeletion(a.tenant, {
        ...entry,
        deletion: `pi_${"2".repeat(16)}`,
        kind: "slot",
        confirmedSeq: 3,
        slotId: `sl_${"3".repeat(16)}`,
        deletions: [],
      } as never);
      await control.write(async (tx) => {
        await tx.query("INSERT INTO anchor_artifacts (tenant, redeleted_up_to) VALUES ($1, 0)", [
          a.tenant,
        ]);
        await tx.query(
          `INSERT INTO anchor_artifact_deletions (tenant, artifact, at, attempt, state)
             VALUES ($1, 'art_1', $2, 'at_1', 'deleted')`,
          [a.tenant, NOW],
        );
        await tx.query(
          `INSERT INTO confirmations (hash, id, key_id, return_hash, account, tenant, kind, object,
             version, issuer, issued_at, expires_at)
             VALUES ($1, $1, 'k1', $2, $3, $4, 'deletion', 'obj', 'v1', 'ci_x', $5, $5)`,
          [`h_${a.tenant}`, `r_${a.tenant}`, o, a.tenant, NOW],
        );
        await tx.query(
          `INSERT INTO web_codes (code_hash, user_id, login, code_challenge, expires_at)
             VALUES ($1, $2, 'l1', 'c', $3)`,
          [`c_${a.tenant}`, o, NOW],
        );
        await tx.query(
          `INSERT INTO web_sessions (token_hash, user_id, login, name, code_hash, established_at, expires_at)
             VALUES ($1, $2, 'l1', $3, $4, $5, $5)`,
          [`s_${a.tenant}`, o, a.name, `c_${a.tenant}`, NOW],
        );
        // An operation it asked for, waiting to be confirmed (13-web-viewer/08-reverification).
        await tx.query(
          `INSERT INTO pending_operations (id, user_id, tenant, web_session, kind, params,
             params_hash, created_at, expires_at, state)
             VALUES ($1, $2, $3, $4, 'export', '{"v":1}', 'p', $5, $5, 'waiting')`,
          [`cf_${a.tenant}`, o, a.tenant, `s_${a.tenant}`, NOW],
        );
        // One the deployer's front end asked for, by its grant and its platform session.
        await tx.query(
          `INSERT INTO pending_operations (id, user_id, tenant, console_grant, login_sid, kind,
             params, params_hash, created_at, expires_at, state)
             VALUES ($1, $2, $3, $4, 'ps', 'export', '{"v":1}', 'p', $5, $5, 'waiting')`,
          [`cf_c_${a.tenant}`, o, a.tenant, `g_${a.tenant}`, NOW],
        );
        // An invitation it sent, and the name its user filled in.
        await tx.query(
          `INSERT INTO invitations (id, tenant, kind, token_hash, sent_by, status, created_at, expires_at, artifact)
             VALUES ($1, $2, 'artifact', $1, $3, 'sent', $4, $4, 'ar_x')`,
          [`in_${a.tenant}`, a.tenant, o, NOW],
        );
        await tx.query(
          "INSERT INTO principal_names (tenant, principal, name) VALUES ($1, $2, $3)",
          [a.tenant, o, a.name],
        );
        // An Artifact it shares.
        await tx.query(
          `INSERT INTO artifact_share_index
             (share, user_id, account_name, tenant, artifact, viewer, restore_count, created_at)
             VALUES ($1, 'u_else', 'someone', $2, 'ar_x', 'v', 0, $3)`,
          [`sh_${a.tenant}`, a.tenant, NOW],
        );
        await tx.query(
          `INSERT INTO artifact_links (token_hash, link, tenant, artifact, created_at)
             VALUES ($1, $1, $2, 'ar_x', $3)`,
          [`pl_${a.tenant}`, a.tenant, NOW],
        );
        await tx.query("INSERT INTO recent_login_issues VALUES ($1, 'ci_m', $2, $3, $3)", [
          a.tenant,
          o,
          NOW,
        ]);
        // A web login, the page form bound to it, and the marker of a sign-in asked for again,
        // bound to its hash; the same of a login that is not this tenant's, which stay.
        await tx.query(
          "INSERT INTO web_logins (id, cookie_hash, user_id, expires_at) VALUES ($1, $1, $2, $3)",
          [`l_${a.tenant}`, o, NOW],
        );
        for (const login of [`l_${a.tenant}`, `other_${a.tenant}`]) {
          await tx.query(
            "INSERT INTO web_forms (hash, bound_to, expires_at) VALUES ($1, $2, $5), ($3, $4, $5)",
            [`f_${login}`, `${login} q`, `m_${login}`, `reauth ${tokenHash(login)} q`, NOW],
          );
        }
        // Remote authorization: a grant with its refresh token, a code, a device code.
        await tx.query(
          `INSERT INTO oauth_grants (id, kind, tenant, client_id, resource, created_at)
             VALUES ($1, 'connection', $2, 'c1', 'r', $3)`,
          [`g_${a.tenant}`, a.tenant, NOW],
        );
        await tx.query(
          `INSERT INTO oauth_refresh_tokens (hash, grant_id, issued_at, expires_at)
             VALUES ($1, $2, $3, $3)`,
          [`t_${a.tenant}`, `g_${a.tenant}`, NOW],
        );
        await tx.query(
          `INSERT INTO oauth_codes (hash, client_id, redirect_uri, code_challenge, resource, user_id,
             login, tenant, scopes, expires_at)
             VALUES ($1, 'c1', 'u', 'c', 'r', $2, 'l1', $3, 'saveslot.read', $4)`,
          [`o_${a.tenant}`, o, a.tenant, NOW],
        );
        await tx.query(
          `INSERT INTO oauth_device_codes (device_hash, user_code, client_id, resource, state, user_id,
             login, tenant, expires_at, interval_s)
             VALUES ($1, $1, 'c1', 'r', 'approved', $2, 'l1', $3, $4, 5)`,
          [`d_${a.tenant}`, o, a.tenant, NOW],
        );
      });
      const d = deletions();
      const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      expect(await d.carryOut(a.tenant)).toMatchObject({ deletion: s.deletion });
      const left = await control.read(async (tx) => {
        const n: Record<string, number> = {};
        for (const [table, col, v] of [
          ["anchors", "tenant", a.tenant],
          ["anchor_deletions", "tenant", a.tenant],
          ["anchor_principals", "tenant", a.tenant],
          ["anchor_artifacts", "tenant", a.tenant],
          ["anchor_artifact_deletions", "tenant", a.tenant],
          ["confirmations", "tenant", a.tenant],
          ["pending_operations", "tenant", a.tenant],
          ["recent_login_issues", "tenant", a.tenant],
          ["invitations", "tenant", a.tenant],
          ["artifact_share_index", "tenant", a.tenant],
          ["artifact_links", "tenant", a.tenant],
          ["principal_names", "tenant", a.tenant],
          ["credentials", "tenant", a.tenant],
          ["web_codes", "user_id", o],
          ["web_sessions", "user_id", o],
          ["web_logins", "user_id", o],
          ["web_forms", "hash", `f_l_${a.tenant}`],
          ["web_forms", "hash", `m_l_${a.tenant}`],
          ["oauth_grants", "tenant", a.tenant],
          ["oauth_refresh_tokens", "hash", `t_${a.tenant}`],
          ["oauth_codes", "tenant", a.tenant],
          ["oauth_device_codes", "tenant", a.tenant],
          ["accounts", "id", o],
          ["external_users", "user_id", o],
          ["external_logins", "user_id", o],
          ["tenants", "id", a.tenant],
        ] as const) {
          const r = await tx.query(`SELECT 1 FROM ${table} WHERE ${col} = $1`, [v]);
          n[table] = (n[table] ?? 0) + r.rows.length;
        }
        return n;
      });
      expect(Object.entries(left).filter(([, n]) => n > 0)).toEqual([]);
      const others = await control.read((tx) =>
        tx.query("SELECT 1 FROM web_forms WHERE hash IN ($1, $2)", [
          `f_other_${a.tenant}`,
          `m_other_${a.tenant}`,
        ]),
      );
      expect(others.rows).toHaveLength(2);
      // Every table with a tenant or a user of its own is among those looked at, but the records
      // kept of a deletion: a table added later fails here until ④ deletes from it.
      const owned = await control.read((tx) =>
        tx.query<{ t: string }>(
          `SELECT DISTINCT table_name AS t FROM information_schema.columns
             WHERE table_schema = current_schema()
               AND column_name IN ('tenant', 'tenant_id', 'user_id')`,
        ),
      );
      const kept = ["deleted_tenants", "tenant_deletion_keys", "unknown_child"];
      expect(owned.rows.map((r) => r.t).filter((t) => !(t in left) && !kept.includes(t))).toEqual(
        [],
      );
      expect(await d.status(s.deletion)).toMatchObject({ state: "completed" });
    },
    T,
  );

  it(
    "logs a row ④ cannot delete past (a foreign key failure), and completes once it is gone",
    async () => {
      const a = await account();
      // A table this version does not know of, pointing at the directory row.
      await control.write(async (tx) => {
        await tx.exec(
          "CREATE TABLE IF NOT EXISTS unknown_child (tenant text NOT NULL REFERENCES tenants (id))",
        );
        await tx.query("INSERT INTO unknown_child (tenant) VALUES ($1)", [a.tenant]);
      });
      try {
        const d = deletions();
        const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
        if (s.kind === "no_tenant") throw new Error("a tenant");
        const failed: DeletionStepFailed[] = [];
        await d.scan(
          () => {},
          (_, f) => failed.push(f),
        );
        expect(
          failed
            .filter((f) => f.deletion === s.deletion)
            .map((f) => [f.step, (f.cause as { sqlState?: unknown }).sqlState]),
        ).toEqual([["catalog", "23503"]]);
        expect(await rowOf(a.tenant)).toMatchObject({ state: "purging" });
        await control.write((tx) =>
          tx.query("DELETE FROM unknown_child WHERE tenant = $1", [a.tenant]),
        );
        expect(await d.carryOut(a.tenant)).toMatchObject({ deletion: s.deletion });
      } finally {
        await control.write((tx) => tx.exec("DROP TABLE IF EXISTS unknown_child"));
      }
    },
    T,
  );

  it(
    "a cell that does not answer: asked once a round, its other tenants left to the next, which asks another first; other cells' go on; the control database not held meanwhile",
    async () => {
      const db = oneTransaction(control);
      const d = deletions(undefined, db);
      const here = [await account(), await account(), await account()];
      const there = await account("cell_b");
      for (const a of [...here, there]) await d.start({ tenant: a.tenant }, { graceS: 0 });
      const names = here.map((a) => dbOf(a.entry));
      const opened: string[] = [];
      const heldBy: number[] = [];
      onOpen = (database) => {
        if (!names.includes(database)) return;
        opened.push(database);
        heldBy.push(db.open());
      };
      const round = async () => {
        opened.length = 0;
        await d.scan(
          () => {},
          (_, f) => {
            throw f;
          },
        );
        return [...opened];
      };
      for (const n of names) unreachable.add(n);
      try {
        const asked = [await round(), await round(), await round()];
        expect(asked.map((x) => x.length)).toEqual([1, 1, 1]);
        // One database that never answers does not keep the others from their turn.
        expect(new Set(asked.flat())).toEqual(new Set(names));
        expect(await rowOf(there.tenant)).toBeUndefined();
        for (const a of here) expect(await rowOf(a.tenant)).toMatchObject({ state: "deleting" });
        for (const n of names) unreachable.delete(n);
        expect(await round()).toHaveLength(3);
        for (const a of here) expect(await rowOf(a.tenant)).toBeUndefined();
        expect(heldBy).toEqual(heldBy.map(() => 0));
      } finally {
        onOpen = () => {};
        for (const n of names) unreachable.delete(n);
      }
    },
    T,
  );

  it.each([
    ["the freeze read back", "read"],
    ["which server it is", "server"],
    ["which server it is, the database not there", "missing"],
  ] as const)(
    "a cell that stops answering once opened, at %s: the round ends in time, the deletion as it was, the control database answers meanwhile; done at the next",
    async (_, at) => {
      const db = oneTransaction(control);
      const cell: Cell = { dropped: [], residues: 0 };
      const d = deletions(cell, db);
      const a = await account();
      const other = await account();
      await d.start({ tenant: a.tenant }, { graceS: 0 });
      await d.start({ tenant: other.tenant }, { graceS: 0 });
      const name = dbOf(a.entry);
      if (at === "read") mute.add(name);
      else cell.silent = true;
      if (at === "missing") missing.add(name);
      const opened: string[] = [];
      onOpen = (database) => opened.push(database);
      const began = Date.now();
      let answered: number | undefined;
      try {
        const round = d.scan(
          () => {},
          (_, f) => {
            throw f;
          },
        );
        await vi.waitFor(() => expect(db.open()).toBe(1), { timeout: 10_000, interval: 5 });
        // As an authentication's read, which waits for the one connection.
        const read = db
          .read((tx) => tx.query("SELECT 1"))
          .then(() => {
            answered = Date.now() - began;
          });
        await round;
        await read;
        // The wait is 2 s here (`freezeLockWaitMs`), once a round for the cell.
        expect(answered).toBeLessThan(8_000);
        expect(await rowOf(a.tenant)).toMatchObject({ state: "deleting" });
        expect(await rowOf(other.tenant)).toMatchObject({ state: "deleting" });
        expect(opened).toEqual([name]);
        expect(severed.has(name)).toBe(at === "read");
        expect(await d.status(a.tenant)).not.toHaveProperty("waiting");
      } finally {
        onOpen = () => {};
        mute.delete(name);
        missing.delete(name);
        cell.silent = false;
      }
      await d.scan(
        () => {},
        (_, f) => {
          throw f;
        },
      );
      expect(await rowOf(a.tenant)).toBeUndefined();
    },
    T,
  );

  it(
    "a database found missing, whose opening again under the row lock is never answered: the round ends in time, the deletion as it was; a store that comes later is closed",
    async () => {
      const db = oneTransaction(control);
      const d = deletions({ dropped: [], residues: 0 }, db);
      const a = await account();
      await d.start({ tenant: a.tenant }, { graceS: 0 });
      const name = dbOf(a.entry);
      missing.add(name);
      let answer: () => void = () => {};
      const answered = new Promise<void>((ok) => {
        answer = ok;
      });
      let openings = 0;
      stalled = (database) => (database === name && ++openings === 2 ? answered : undefined);
      const closed = vi.fn();
      const open = backend.open;
      const spy = vi.spyOn(backend, "open").mockImplementation(async (ref, o) => {
        const store = await open(ref, o);
        const close = store.close.bind(store);
        store.close = async () => {
          await close();
          closed();
        };
        return store;
      });
      try {
        const began = Date.now();
        expect(await d.carryOut(a.tenant)).toBe("retry");
        // The wait is 2 s here (`freezeLockWaitMs`).
        expect(Date.now() - began).toBeLessThan(8_000);
        expect(openings).toBe(2);
        expect(db.open()).toBe(0);
        expect(await rowOf(a.tenant)).toMatchObject({ state: "deleting" });
        expect(closed).not.toHaveBeenCalled();
        missing.delete(name);
        answer();
        await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1), { timeout: 10_000 });
      } finally {
        answer();
        spy.mockRestore();
        stalled = () => undefined;
        missing.delete(name);
      }
      expect(await d.carryOut(a.tenant)).toHaveProperty("deletion");
      expect(await rowOf(a.tenant)).toBeUndefined();
    },
    T,
  );

  it(
    "leaves a tenant another process is carrying out (its holder lock)",
    async () => {
      const a = await account();
      const d = deletions();
      await d.start({ tenant: a.tenant }, { graceS: 0 });
      heldNow.add(a.tenant);
      try {
        expect(await d.carryOut(a.tenant)).toBe("busy");
      } finally {
        heldNow.delete(a.tenant);
      }
      expect(await rowOf(a.tenant)).toMatchObject({ state: "deleting" });
    },
    T,
  );

  it(
    "refuses a withdrawal past ①",
    async () => {
      const a = await account();
      const d = deletions({
        dropped: [],
        residues: 0,
        dropFails: Object.assign(new Error("in use"), { sqlState: "55006" }),
      });
      const s = await d.start({ tenant: a.tenant }, { graceS: 0 });
      if (s.kind === "no_tenant") throw new Error("a tenant");
      expect(await d.carryOut(a.tenant)).toBe("retry");
      await expect(d.withdraw(s.deletion)).rejects.toMatchObject({
        code: "refused",
        why: "purging",
      });
    },
    T,
  );
});

describe("errorKind", () => {
  it("gives a code or a class name, never the message", () => {
    expect(errorKind(Object.assign(new Error("secret text"), { code: "ECONNRESET" }))).toBe(
      "ECONNRESET",
    );
    expect(errorKind(new TypeError("secret text"))).toBe("TypeError");
    expect(errorKind(Object.assign(new Error("x"), { code: "a code with spaces" }))).toBe("Error");
    expect(errorKind(undefined)).toBe("unknown");
  });
});
