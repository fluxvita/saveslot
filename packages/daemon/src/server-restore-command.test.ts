// `saveslot server restore` (06-cli §4.1 «Operations commands for self-hosted servers», §6.2; 02-architecture §8) on a real
// control database and tenants, on either backend (`pnpm test:postgres` runs this file on
// PostgreSQL): the tenant named by its ID or by its local account's name, the flow run on it, and
// each refusal with its exit code and nothing changed. A put-back database is a log that ends before the control
// plane's high water mark, as in the service's tests. Fictional IDs.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addLocalUser,
  createServerTenant,
  disableLocalUser,
  initControlPlane,
  initLocalAccounts,
  initOAuthTables,
  type LocalAccounts,
  RestoreError,
  type RestoreErrorCode,
  type ServerControlPlane,
  serverGeneration,
  type TenantId,
} from "@fluxvita/saveslot-service";
import { type ControlDatabase, PostgresStoreError } from "@fluxvita/saveslot-store-postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import { serverCommand } from "./server-commands.ts";
import { SERVER_LOCK } from "./server-lock.ts";
import type { ServerRestoreIO } from "./server-restore-command.ts";
import { restoreRefusal } from "./server-restore-command.ts";
import { TEXTS } from "./texts.ts";

/** A store the test backend opens. */
type Store = Awaited<ReturnType<ReturnType<typeof testBackend>["open"]>>;
type Backend = NonNullable<ServerRestoreIO["backend"]>;

const T = 120_000;
const NOW = "2026-11-21T10:00:00.000Z";
const CELL = "main";
const root = mkdtempSync(join(tmpdir(), "saveslot-server-restore-cmd-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

/** A password no output may hold. */
const SECRET = "pw-4e7a-must-not-show";

const stores: Store[] = [];
afterAll(async () => {
  for (const s of stores) await s.close().catch(() => {});
}, T);

/** A server tenant's database is a directory of the test backend. */
const backend: Backend = {
  open: (ref, opts) => {
    if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
    return testBackend().open({ kind: "pglite", dir: join(root, ref.cell, ref.database) }, opts);
  },
};

let n = 0;
/** A control database of its own, its tables made unless `bare`; `close` leaves it open. */
async function controlDb(o: { bare?: boolean } = {}) {
  const dir = join(root, `control${n++}`);
  const store = await testBackend().open({ kind: "pglite", dir }, { create: true });
  stores.push(store);
  const cp = o.bare ? undefined : await initControlPlane(store);
  const db: ControlDatabase = {
    read: store.read.bind(store),
    write: store.write.bind(store),
    close: async () => {},
    onLost: () => {},
  };
  return { store, cp, db, dir };
}

const env = {
  SAVESLOT_CONTROL_DATABASE_URL: `postgres://saveslot:${SECRET}@db.internal/saveslot_control`,
  SAVESLOT_CELL_DATABASE_URL: `postgres://saveslot:${SECRET}@db.internal/postgres`,
  SAVESLOT_PUBLIC_URL: "https://saveslot.example.com",
  SAVESLOT_HANDLE_KEY_FILE: join(root, "unused.key"),
};

async function restore(
  argv: string[],
  o: { db?: ControlDatabase; env?: Record<string, string>; backend?: Backend } = {},
): Promise<{ code: number; out: string; err: string; opened: number }> {
  let out = "";
  let err = "";
  let opened = 0;
  const code = await serverCommand(["restore", ...argv], {
    out: (l) => {
      out += `${l}\n`;
    },
    err: (l) => {
      err += `${l}\n`;
    },
    env: o.env ?? env,
    openControl: async () => {
      opened++;
      if (o.db === undefined) throw new Error("unreachable in this test");
      return o.db;
    },
    backend: o.backend ?? backend,
    now: () => NOW,
  });
  expect(out + err).not.toContain(SECRET);
  return { code, out, err, opened };
}

/** The tenant's log's end. */
async function logEnd(cp: ServerControlPlane, id: TenantId): Promise<number> {
  const e = await cp.tenant(id);
  const s = await backend.open((e as NonNullable<typeof e>).ref, { create: false });
  try {
    return await s.read(
      async (tx) =>
        Number(
          (await tx.query<{ m: unknown }>("SELECT max(seq) AS m FROM log_events")).rows[0]?.m,
        ) || 0,
    );
  } finally {
    await s.close();
  }
}

let owners = 0;
/** A tenant, its database put back: the live log had gone 5 further than the database's. */
async function putBack(c: Awaited<ReturnType<typeof controlDb>>) {
  const cp = c.cp as ServerControlPlane;
  const { id: tenant } = await createServerTenant({
    control: cp,
    backend,
    owner: `u_${String(++owners).padStart(26, "0")}`,
    cell: CELL,
    cells: new Set([CELL]),
    now: NOW,
  });
  const high = (await logEnd(cp, tenant)) + 5;
  await cp.anchors.advanceHighWater(tenant, high);
  return { tenant, high };
}

/** What the restore tells the command of, beside what it does: places it did not look at. */
const passedOver = vi.hoisted(() => [] as { deletion: string; positions: number }[]);
const leftOut = vi.hoisted(() => [] as { deletion: string; positions: number }[]);
vi.mock("@fluxvita/saveslot-service", async (original) => {
  const real = await original<typeof import("@fluxvita/saveslot-service")>();
  return {
    ...real,
    restoreTenantFromBackup: async (o: Parameters<typeof real.restoreTenantFromBackup>[0]) => {
      if (passedOver.length > 0) o.onPositionsPassedOver?.(passedOver as never);
      for (const x of leftOut) o.onPositionsLeftOut?.(x as never);
      return real.restoreTenantFromBackup(o);
    },
  };
});
afterEach(() => {
  passedOver.length = 0;
  leftOut.length = 0;
});

describe("saveslot server restore", () => {
  let c: Awaited<ReturnType<typeof controlDb>>;
  beforeAll(async () => {
    c = await controlDb();
  }, T);

  it(
    "--tenant: the flow runs on that tenant; its restore count and log end are told",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const { tenant, high } = await putBack(c);
      const r = await restore(["--tenant", tenant], { db: c.db });
      expect(r.err).toBe("");
      expect(r.code).toBe(0);
      const a = await cp.anchors.read(tenant);
      expect(a).toMatchObject({ restoreCount: 1, highWater: high + 1 });
      expect(await logEnd(cp, tenant)).toBe(high + 1);
      expect(r.out).toContain(`Restored tenant ${tenant}`);
      expect(r.out).toContain(`restore count is 1; its log ends at seq ${high + 1}`);
    },
    T,
  );

  it(
    "register positions it did not look at are a line of the log for each deletion, with how many",
    async () => {
      const { tenant } = await putBack(c);
      const deletion = `dl_${"1".repeat(16)}`;
      passedOver.push({ deletion, positions: 3 });
      const r = await restore(["--tenant", tenant], { db: c.db });
      expect(r.code).toBe(0);
      const lines = r.err.trim().split("\n");
      expect(lines).toHaveLength(1);
      for (const x of ["restore_positions_not_checked", tenant, deletion, "3"])
        expect(lines[0]).toContain(x);
    },
    T,
  );

  it(
    "names on its log the deletion whose list made again leaves out places with content, and how many (03-deletion «Listed positions are recognized by their events»)",
    async () => {
      const { tenant } = await putBack(c);
      const deletion = `dl_${"1".repeat(16)}`;
      leftOut.push({ deletion, positions: 2 });
      const r = await restore(["--tenant", tenant], { db: c.db });
      expect(r.code).toBe(0);
      const lines = r.err.trim().split("\n");
      expect(lines).toHaveLength(1);
      for (const x of ["restore_positions_left_out", tenant, deletion, "2"])
        expect(lines[0]).toContain(x);
    },
    T,
  );

  it(
    "raises the server generation by one: a server that reconnects after it does not serve on (02-architecture §7 «Break of the control database»)",
    async () => {
      const { tenant } = await putBack(c);
      const before = await serverGeneration(c.db);
      expect((await restore(["--tenant", tenant], { db: c.db })).code).toBe(0);
      expect(await serverGeneration(c.db)).toBe(before + 1n);
    },
    T,
  );

  it(
    "only the tenant named: another put back is not touched",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const one = await putBack(c);
      const other = await putBack(c);
      const r = await restore(["--tenant", one.tenant], { db: c.db });
      expect(r.code).toBe(0);
      expect(r.out).toContain(`Restored tenant ${one.tenant}`);
      expect(await cp.anchors.read(one.tenant)).toMatchObject({ restoreCount: 1 });
      expect(await cp.anchors.read(other.tenant)).toMatchObject({ restoreCount: 0 });
    },
    T,
  );

  it(
    "a restore an earlier run began is finished, and said so",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const { tenant } = await putBack(c);
      await cp.anchors.beginRestore(tenant, "rs_0000000000000007");
      const r = await restore(["--tenant", tenant], { db: c.db });
      expect(r.code).toBe(0);
      expect(r.out).toContain(`Finished the restore of tenant ${tenant} that an earlier run began`);
      expect((await cp.anchors.read(tenant)).restoreInProgress).toBeUndefined();
    },
    T,
  );

  it.each([
    [[]],
    // Given twice: refused, not the last one taken (06 §6.2).
    [["--tenant", "tn_00000000000000000000000001", "--tenant", "tn_00000000000000000000000002"]],
    [["--tenant", ""]],
    // Exactly one of --tenant and --user.
    [["--tenant", "tn_00000000000000000000000001", "--user", "ann"]],
    [["--user", "ann", "--user", "bo"]],
    [["--user", ""]],
    [["--user"]],
    [["tn_00000000000000000000000001"]],
    [["--tenant"]],
    [["--name", "ann"]],
  ])("%j: usage error 2, the control database not opened", async (argv) => {
    const r = await restore(argv);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^error: /);
    expect(r.opened).toBe(0);
  });

  it("an argument that is not an option is named in the usage error", async () => {
    const r = await restore(["--tenant", "tn_00000000000000000000000001", "extra"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("'extra'");
  });

  it("a configuration refused: 5, the control database not opened", async () => {
    const { SAVESLOT_PUBLIC_URL: _, ...partial } = env;
    const r = await restore(["--tenant", "tn_00000000000000000000000001"], { env: partial });
    expect(r.code).toBe(5);
    expect(r.err).toContain("SAVESLOT_PUBLIC_URL is not set");
    expect(r.opened).toBe(0);
  });

  it("the control database not reached: 7", async () => {
    const r = await restore(["--tenant", "tn_00000000000000000000000001"]);
    expect(r.code).toBe(7);
    expect(r.err).toContain("SAVESLOT_CONTROL_DATABASE_URL");
    expect(r.opened).toBe(1);
  });

  it(
    "a control database without tables: 5, none made",
    async () => {
      const bare = await controlDb({ bare: true });
      const tables = () =>
        bare.store.read(async (tx) =>
          (
            await tx.query(
              "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1",
            )
          ).rows.map((x) => x["table_name"]),
        );
      const before = await tables();
      expect(before).not.toContain("control_meta");
      const r = await restore(["--tenant", "tn_00000000000000000000000001"], { db: bare.db });
      expect(r.code).toBe(5);
      expect(r.err).toContain("nothing was done");
      expect(await tables()).toEqual(before);
    },
    T,
  );

  it("a restore refused at the bound of its search on orders says so, with the orders tried and the bound", () => {
    const told = (search?: { tried: number; bound: boolean; limit: number }) =>
      TEXTS.server.restoreFlowRefused(
        "deletion_again_not_implemented",
        ["pi_0000000000000001"],
        "items_restored",
        true,
        search,
      );
    const at = told({ tried: 8, bound: true, limit: 8 });
    expect(at).toContain("reached its bound");
    expect(at).toContain(
      "it tried 8 orders besides the registry's (bound: 8 for a group of steps)",
    );
    expect(at).toContain("pi_0000000000000001");
    expect(at).toContain("items_restored");
    for (const search of [undefined, { tried: 3, bound: false, limit: 8 }]) {
      expect(told(search)).not.toContain("bound");
      expect(told(search)).toContain("cannot carry out on the restored database yet");
    }
  });

  it.each([
    "deletion_again_not_implemented",
    "registry_log_impossible",
    "positions_not_cleared",
  ] as const)(
    "a restore refused (%s) where the search on orders stopped at its bound: the message says so, with the orders tried and the bound",
    (code) => {
      const at = { tried: 8, bound: true, limit: 8 };
      const told = restoreRefusal(
        new RestoreError(code, "refused", ["pi_0000000000000001"], "items_restored", at),
      );
      expect(told).toContain("reached its bound");
      expect(told).toContain(
        "it tried 8 orders besides the registry's (bound: 8 for a group of steps)",
      );
      expect(told).toContain("pi_0000000000000001");
      for (const search of [undefined, { tried: 3, bound: false, limit: 8 }]) {
        const plain = restoreRefusal(
          new RestoreError(code, "refused", ["pi_0000000000000001"], "items_restored", search),
        );
        expect(plain).not.toContain("bound");
      }
    },
  );

  it("deleted content left in every order tried: at the bound, it is not said to be in the backup", () => {
    const told = (search?: { tried: number; bound: boolean; limit: number }) =>
      restoreRefusal(
        Object.assign(
          new RestoreError(
            "positions_not_cleared",
            "refused",
            ["pi_0000000000000001"],
            undefined,
            search,
          ),
          { beforeWriting: true },
        ),
      );
    const said = "is in the restored database";
    const at = told({ tried: 8, bound: true, limit: 8 });
    expect(at).not.toContain(said);
    expect(at).toContain("but not all of them");
    // Nor is the way past another timeline's places given: that the content is there is not known.
    const wayOn =
      "put back the last backup taken before these deletions that has all that they deleted";
    expect(at).not.toContain(wayOn);
    for (const search of [undefined, { tried: 3, bound: false, limit: 8 }]) {
      expect(told(search)).toContain(said);
      expect(told(search)).toContain(wayOn);
      expect(told(search)).not.toContain("but not all of them");
    }
  });

  describe("whether anything was written, told by every refusal of the flow", () => {
    const codes: Record<RestoreErrorCode, true> = {
      deletion_again_not_implemented: true,
      registry_log_impossible: true,
      positions_not_cleared: true,
      log_empty: true,
      import_in_progress: true,
    };
    const untouched = /nothing was (done|changed)/i;
    const begun = "This restore has begun and is not finished";
    const told = (code: RestoreErrorCode | "connections", beforeWriting: boolean) =>
      code === "connections"
        ? TEXTS.server.restoreConnectionStateImpossible(["ci_1"], beforeWriting)
        : restoreRefusal(
            Object.assign(new RestoreError(code, "refused", ["pi_0000000000000001"]), {
              beforeWriting,
            }),
          );
    // An import and a restore are never in progress together: `beginImport` refuses a tenant with
    // the restore's marker, and the flow one with the import's before it sets its own.
    const all = (Object.keys(codes) as RestoreErrorCode[]).filter(
      (c) => c !== "import_in_progress",
    );
    it.each([...all, "connections"] as const)("%s", (code) => {
      expect(told(code, true)).toMatch(untouched);
      expect(told(code, true)).not.toContain(begun);
      expect(told(code, false)).not.toMatch(untouched);
      expect(told(code, false)).toContain(begun);
      // What to do next, in both.
      expect(told(code, false)).toMatch(/run this command again|report it/);
    });
    it("a restore begun goes on with the database it began on, then a report", () => {
      const other = /newer backup|the database it had before/;
      expect(told("deletion_again_not_implemented", true)).toMatch(other);
      expect(told("positions_not_cleared", true)).toMatch(other);
      for (const code of [...all, "connections"] as const) {
        expect(told(code, false)).not.toMatch(other);
        expect(told(code, false)).toContain("put back the same backup the restore began on");
        expect(told(code, true)).not.toContain("the restore began on");
        if (code === "log_empty") continue;
        expect(told(code, false)).toContain("Go on with the database this restore began on");
        expect(told(code, false)).toContain("If it is refused again, report it");
      }
    });
  });

  it("an executed deletion's places holding content: the backup may be good, and which one to restore first", () => {
    const told = (beforeWriting: boolean) =>
      restoreRefusal(
        Object.assign(new RestoreError("positions_not_cleared", "refused", ["pi_1"]), {
          beforeWriting,
        }),
      );
    expect(told(true)).toContain("The backup itself may be good");
    expect(told(true)).toContain(
      "the last backup taken before these deletions that has all that they deleted",
    );
    expect(told(true)).toContain(
      "do this for each deletion in turn, the earliest first: the refusal then names the ones left",
    );
    expect(told(true)).toContain("do the same with an older such backup; if none helps, report it");
    expect(told(true)).toContain("with the server not started in between");
    // Another backup in its place while a restore is under way is what the way on there warns of.
    expect(told(false)).not.toContain("the last backup taken before");
  });

  it("the deletions carried out again are listed under their own heading", () => {
    const tenant = "tn_00000000000000000000000001";
    const none = { confirmed: [], executed: [], cancelled: [], marked: [], corrected: [] };
    const told = (executed: string[]) =>
      TEXTS.server.restored(tenant, {
        restoreCount: 1,
        logEnd: 12,
        resumed: false,
        leftBlocks: 0,
        clearingsAbsent: 0,
        reapplied: { revoked: [], ranges: [], members: { revoked: [], changed: [] } },
        deletions: { ...none, executed },
      });
    const lines = told(["pi_0000000000000001", "pi_0000000000000002"]).split("\n");
    const at = lines.indexOf(
      "Deletions carried out again (carried out after the backup was taken):",
    );
    expect(at).toBeGreaterThan(-1);
    expect(lines.slice(at + 1, at + 3)).toEqual(["  pi_0000000000000001", "  pi_0000000000000002"]);
    expect(told([])).not.toContain("carried out again");
  });

  it("blocks an earlier version's deletions left, by kind and number, and nothing where there are none", () => {
    const none = { confirmed: [], executed: [], cancelled: [], marked: [], corrected: [] };
    const told = (left?: { groupKeys: number; decisions: number }, leftBlocks = 0) =>
      TEXTS.server
        .restored("tn_00000000000000000000000001", {
          restoreCount: 1,
          logEnd: 12,
          resumed: false,
          leftBlocks,
          clearingsAbsent: 0,
          reapplied: { revoked: [], ranges: [], members: { revoked: [], changed: [] } },
          deletions: { ...none, ...(left === undefined ? {} : { left }) },
        })
        .split("\n");
    const under = (lines: string[]) => {
      const at = lines.findIndex((l) => l.startsWith("Left in the restored database"));
      return at < 0 ? undefined : lines.slice(at + 1, -1);
    };
    expect(under(told())).toBeUndefined();
    expect(under(told({ groupKeys: 2, decisions: 0 }))).toEqual([
      "  group keys of derived tables (deleted text itself): 2",
    ]);
    expect(under(told({ groupKeys: 1, decisions: 3 }))).toEqual([
      "  group keys of derived tables (deleted text itself): 1",
      "  hashes of decisions (short deleted content can be guessed from one): 3",
    ]);
    // Counted with every other, and the command to clear them named: not said twice.
    expect(under(told({ groupKeys: 1, decisions: 3 }, 4))).toBeUndefined();
  });

  it("content earlier versions left: how much is in the backup, and the clearings it has nothing of yet", () => {
    const tenant = "tn_00000000000000000000000001";
    const told = (leftBlocks: number | "failed", clearingsAbsent: number | "failed") =>
      TEXTS.server.restored(tenant, {
        restoreCount: 1,
        logEnd: 12,
        resumed: false,
        leftBlocks,
        clearingsAbsent,
        reapplied: { revoked: [], ranges: [], members: { revoked: [], changed: [] } },
        deletions: { confirmed: [], executed: [], cancelled: [], marked: [], corrected: [] },
      });
    expect(told(0, 0)).not.toMatch(/left content|earlier versions/);
    expect(told(2, 0)).toContain(
      `is in the restored database: 2. To see where and clear it: saveslot server tenant clear-left --tenant ${tenant}`,
    );
    expect(told("failed", 0)).toContain("could not be checked");
    expect(told(0, "failed")).toContain("could not be checked");
    expect(told(0, 1)).toContain(
      "which this backup has nothing of yet: 1. When a later backup that has it is restored, it is cleared again.",
    );
  });

  it("a whole slot's deletion made up: its slot, when due again and how to cancel, a backup older than the slot, the privacy deletions carried out with it", () => {
    const tenant = "tn_00000000000000000000000001";
    const W1 = "pi_0000000000000011";
    const W2 = "pi_0000000000000012";
    const W3 = "pi_0000000000000013";
    const W4 = "pi_0000000000000014";
    const W5 = "pi_0000000000000015";
    const W6 = "pi_0000000000000016";
    const P = "pi_0000000000000001";
    const lines = TEXTS.server
      .restored(tenant, {
        restoreCount: 1,
        logEnd: 12,
        resumed: false,
        leftBlocks: 0,
        clearingsAbsent: 0,
        reapplied: { revoked: [], ranges: [], members: { revoked: [], changed: [] } },
        deletions: {
          confirmed: [W1, W4],
          executed: [P, W2, W3],
          cancelled: [W5],
          marked: [W6],
          corrected: [],
          slots: [
            {
              deletion: W1,
              slotId: "sl_AAAAAAAAAAAAAAAA",
              did: "confirmed",
              slotInLog: true,
              dueAt: "2026-12-29T09:00:00.000Z",
            },
            {
              deletion: W2,
              slotId: "sl_BBBBBBBBBBBBBBBB",
              did: "executed",
              slotInLog: true,
              alsoExecuted: [P],
            },
            { deletion: W3, slotId: "sl_CCCCCCCCCCCCCCCC", did: "executed", slotInLog: false },
            {
              deletion: W4,
              slotId: "sl_DDDDDDDDDDDDDDDD",
              did: "confirmed",
              slotInLog: false,
              dueAt: "2026-12-29T09:00:00.000Z",
            },
            { deletion: W5, slotId: "sl_EEEEEEEEEEEEEEEE", did: "cancelled", slotInLog: true },
            { deletion: W6, slotId: "sl_FFFFFFFFFFFFFFFF", did: "marked", slotInLog: false },
          ],
        },
      })
      .split("\n");
    const under = (heading: string, n: number) => {
      const at = lines.indexOf(heading);
      expect(at).toBeGreaterThan(-1);
      return lines.slice(at + 1, at + 1 + n);
    };
    expect(under("Deletions confirmed again (confirmed after the backup was taken):", 2)).toEqual([
      `  ${W1} (whole slot sl_AAAAAAAAAAAAAAAA): due 2026-12-29T09:00:00.000Z; cancel with saveslot deletion cancel ${W1}`,
      `  ${W4} (whole slot sl_DDDDDDDDDDDDDDDD): due 2026-12-29T09:00:00.000Z; cancel with saveslot deletion cancel ${W4}; the backup is older than the slot`,
    ]);
    expect(under("Deletions withdrawn again (withdrawn after the backup was taken):", 1)).toEqual([
      `  ${W5} (whole slot sl_EEEEEEEEEEEEEEEE)`,
    ]);
    expect(
      under(
        "Deletions with nothing of theirs in the restored database (recorded as absent at this restore):",
        1,
      ),
    ).toEqual([`  ${W6} (whole slot sl_FFFFFFFFFFFFFFFF): the backup is older than the slot`]);
    expect(
      under("Deletions carried out again (carried out after the backup was taken):", 3),
    ).toEqual([
      `  ${P}`,
      `  ${W2} (whole slot sl_BBBBBBBBBBBBBBBB): carried out with it: ${P}`,
      `  ${W3} (whole slot sl_CCCCCCCCCCCCCCCC): the backup is older than the slot`,
    ]);
  });

  it(
    "a tenant the directory does not have: 4",
    async () => {
      const t = await restore(["--tenant", "tn_99999999999999999999999999"], { db: c.db });
      expect(t.code).toBe(4);
      expect(t.err).toContain("no such tenant");
    },
    T,
  );

  it(
    "a connection only the control database has disabled: 5, told by whether the restore has begun",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const { tenant } = await putBack(c);
      const phone = `ci_${"5".repeat(16)}`;
      const entry = await cp.tenant(tenant);
      const store = await backend.open((entry as NonNullable<typeof entry>).ref, { create: false });
      try {
        await store.write((tx) =>
          tx.query(
            `INSERT INTO principals (id, kind, name, scopes, state, registered_seq)
             VALUES ($1, 'connection', 'phone', '["saveslot.read"]', 'active', 1)`,
            [phone],
          ),
        );
      } finally {
        await store.close();
      }
      await cp.anchors.putPrincipals(tenant, [
        {
          principal: phone,
          state: "disabled",
          scopes: ["saveslot.read"],
        },
      ]);
      const first = await restore(["--tenant", tenant], { db: c.db });
      expect(first.code).toBe(5);
      expect(first.err).toContain(phone);
      expect(first.err).toContain("Nothing was changed");
      await cp.anchors.beginRestore(tenant, `rs_${"6".repeat(16)}`);
      const again = await restore(["--tenant", tenant], { db: c.db });
      expect(again.code).toBe(5);
      expect(again.err).toContain("This restore has begun and is not finished");
      expect(again.err).not.toMatch(/nothing was/i);
    },
    T,
  );

  it(
    "a tenant whose creation has not finished: 5, nothing opened",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const id = `tn_${"8".repeat(26)}` as TenantId;
      await cp.registerTenant({
        id,
        owner: `u_${"8".repeat(26)}`,
        ref: { kind: "postgres", cell: CELL, database: id },
      });
      const r = await restore(["--tenant", id], { db: c.db });
      expect(r.code).toBe(5);
      expect(r.err).toContain("creation has not finished");
    },
    T,
  );

  it(
    "a tenant whose database has no log (the backup not put back): 5, the flow's refusal told",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const id = `tn_${"7".repeat(26)}` as TenantId;
      const ref = { kind: "postgres", cell: CELL, database: id } as const;
      await cp.registerTenant({ id, owner: `u_${"7".repeat(26)}`, ref });
      await cp.activateTenant(id);
      mkdirSync(join(root, CELL), { recursive: true });
      await (await backend.open(ref, { create: true })).close();
      const r = await restore(["--tenant", id], { db: c.db });
      expect(r.code).toBe(5);
      expect(r.err).toContain("has no log");
      expect(r.err).toContain("Nothing was done");
      expect(await cp.anchors.read(id)).toMatchObject({ restoreCount: 0 });
      // The same with a restore an earlier run began: 5 still, not said to be untouched.
      await cp.anchors.beginRestore(id, `rs_${"7".repeat(16)}`);
      const again = await restore(["--tenant", id], { db: c.db });
      expect(again.code).toBe(5);
      expect(again.err).toContain("This restore has begun and is not finished");
      expect(again.err).toContain("run this command again");
      expect(again.err).not.toMatch(/nothing was/i);
    },
    T,
  );

  // On PostgreSQL the backend refuses both when it opens them, before the flow looks for a log.
  it.each([
    ["missing", undefined],
    ["empty", new PostgresStoreError("store_not_found", "the tenant's database is empty")],
  ] as const)(
    "a tenant whose database is %s, refused at its open: 5, told as one with no log",
    async (what, refused) => {
      const cp = c.cp as ServerControlPlane;
      const digit = what === "missing" ? "4" : "3";
      const id = `tn_${digit.repeat(26)}` as TenantId;
      const ref = { kind: "postgres", cell: CELL, database: id } as const;
      await cp.registerTenant({ id, owner: `u_${digit.repeat(26)}`, ref });
      await cp.activateTenant(id);
      const o = {
        db: c.db,
        ...(refused === undefined ? {} : { backend: { open: () => Promise.reject(refused) } }),
      };
      const first = await restore(["--tenant", id], o);
      expect(first.code).toBe(5);
      expect(first.out).toBe("");
      expect(first.err).toBe(
        "error: the tenant's database is missing or has no log: put back the backup first. Nothing was done\n",
      );
      expect(await cp.anchors.read(id)).toMatchObject({ restoreCount: 0 });
      await cp.anchors.beginRestore(id, `rs_${digit.repeat(16)}`);
      const again = await restore(["--tenant", id], o);
      expect(again.code).toBe(5);
      expect(again.err).toContain("This restore has begun and is not finished");
      expect(again.err).toContain("put back the same backup the restore began on");
      expect(again.err).not.toMatch(/nothing was/i);
    },
    T,
  );

  it(
    "an import in progress on a tenant whose database is missing: 5, the import told first",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const id = `tn_${"2".repeat(26)}` as TenantId;
      const ref = { kind: "postgres", cell: CELL, database: id } as const;
      await cp.registerTenant({ id, owner: `u_${"2".repeat(26)}`, ref });
      await cp.activateTenant(id);
      const read = vi
        .spyOn(Object.getPrototypeOf(cp.anchors) as typeof cp.anchors, "read")
        .mockResolvedValue({ importInProgress: "im_1" } as never);
      try {
        const r = await restore(["--tenant", id], { db: c.db });
        expect(r.code).toBe(5);
        expect(r.err).toContain("an import into this tenant is in progress");
      } finally {
        read.mockRestore();
      }
    },
    T,
  );
});

const PASSWORD = "correct horse battery";

describe("saveslot server restore: a tenant's storage format upgrade that fails", () => {
  it(
    "5: the step and the SQLSTATE, and what to do; never the database's message",
    async () => {
      const c = await controlDb();
      const { tenant } = await putBack(c);
      let err = "";
      const code = await serverCommand(["restore", "--tenant", tenant], {
        out: () => {},
        err: (l) => {
          err += `${l}\n`;
        },
        env,
        openControl: async () => c.db,
        // As the PostgreSQL backend fails a step: the database's message, which may quote a stored
        // value, in its own message.
        backend: {
          open: async () => {
            throw new PostgresStoreError(
              "upgrade_failed",
              'upgrading storage format 5 to 6: invalid input syntax for type integer: "MARK-51d0-stored"',
              { sqlState: "22P02", step: "5->6" },
            );
          },
        },
        now: () => NOW,
      });
      expect(code).toBe(5);
      expect(err).toContain("failed at step 5->6 (SQLSTATE 22P02)");
      expect(err).toContain("run the command again");
      expect(err).not.toContain("MARK-51d0");
      expect(err).not.toContain("invalid input syntax");
    },
    T,
  );
});

describe("saveslot server restore: a tenant's database put back without the locale a tenant's is made with", () => {
  for (const code of ["bad_collation", "bad_encoding"] as const) {
    it(
      `${code}: 5, the database named and how to make it, nothing done, no stack`,
      async () => {
        const c = await controlDb();
        const cp = c.cp as ServerControlPlane;
        const { tenant } = await putBack(c);
        const entry = await cp.tenant(tenant);
        if (entry === undefined) throw new Error("the tenant is not in the directory");
        const database = (entry.ref as { database: string }).database;
        let out = "";
        let err = "";
        const run = () =>
          serverCommand(["restore", "--tenant", tenant], {
            out: (l) => {
              out += `${l}\n`;
            },
            err: (l) => {
              err += `${l}\n`;
            },
            env,
            openControl: async () => c.db,
            // As the PostgreSQL backend opens a database made by hand: refused at its open.
            backend: {
              open: async () => {
                throw new PostgresStoreError(code, "the tenant's database is not as made");
              },
            },
            now: () => NOW,
          });
        await expect(run()).resolves.toBe(5);
        expect(out).toBe("");
        expect(err).toContain(`the tenant's database ${database} is not UTF8`);
        expect(err).toContain(
          `CREATE DATABASE "${database}" TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8' LOCALE 'C' OWNER "saveslot"`,
        );
        expect(err).toContain("pg_restore --create");
        expect(err).toContain("nothing was done");
        expect(err).toContain("put the backup back into it");
        expect(err).not.toMatch(/\n\s+at /);
        expect(await cp.anchors.read(tenant)).toMatchObject({ restoreCount: 0 });
        // The same with a restore an earlier run began: not said to be untouched.
        await cp.anchors.beginRestore(tenant, `rs_${"7".repeat(16)}`);
        err = "";
        await expect(run()).resolves.toBe(5);
        expect(err).toContain("This restore has begun and is not finished");
        expect(err).toContain("put back the same backup the restore began on, not another one");
        expect(err).toContain("Then run this command again");
        expect(err).not.toMatch(/nothing was/i);
        // Whether one has begun cannot be read (an anchor a newer saveslot wrote): that error, and
        // not a word on the restore.
        err = "";
        const unread = new Error("the anchor is of a newer format");
        const read = c.db.read;
        c.db.read = (f) =>
          read((tx) =>
            f({
              ...tx,
              query: (sql: string, params?: never) =>
                /anchor/i.test(sql) ? Promise.reject(unread) : tx.query(sql, params),
            } as never),
          );
        await expect(run()).rejects.toBe(unread);
        expect(err).toBe("");
      },
      T,
    );
  }
});

describe("saveslot server restore --user", () => {
  let c: Awaited<ReturnType<typeof controlDb>>;
  let accounts: LocalAccounts;
  beforeAll(async () => {
    c = await controlDb();
    await initOAuthTables(c.store);
    accounts = await initLocalAccounts(c.store);
  }, T);

  /** `name`'s account and tenant, its database put back as `putBack` does. */
  async function putBackAccount(name: string) {
    const cp = c.cp as ServerControlPlane;
    const { tenant } = await addLocalUser(accounts, {
      control: cp,
      backend,
      name,
      password: PASSWORD,
      cell: CELL,
      cells: new Set([CELL]),
      now: NOW,
    });
    const high = (await logEnd(cp, tenant)) + 5;
    await cp.anchors.advanceHighWater(tenant, high);
    return { tenant, high };
  }

  it(
    "the account's tenant is restored, and named; another account's is not touched",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const alex = await putBackAccount("alex");
      const bo = await putBackAccount("bo");
      const r = await restore(["--user", "alex"], { db: c.db });
      expect(r.err).toBe("");
      expect(r.code).toBe(0);
      expect(r.out).toContain(`The account "alex"'s tenant is ${alex.tenant}`);
      expect(r.out).toContain(`Restored tenant ${alex.tenant}`);
      expect(await cp.anchors.read(alex.tenant)).toMatchObject({
        restoreCount: 1,
        highWater: alex.high + 1,
      });
      expect(await logEnd(cp, alex.tenant)).toBe(alex.high + 1);
      expect(await cp.anchors.read(bo.tenant)).toMatchObject({ restoreCount: 0 });
    },
    T,
  );

  it(
    "the same as --tenant: two accounts' tenants, one named each way, end alike",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const byName = await putBackAccount("cass");
      const byId = await putBackAccount("dana");
      const a = await restore(["--user", "cass"], { db: c.db });
      const b = await restore(["--tenant", byId.tenant], { db: c.db });
      expect([a.code, b.code]).toEqual([0, 0]);
      for (const t of [byName, byId]) {
        expect(await cp.anchors.read(t.tenant)).toMatchObject({
          restoreCount: 1,
          highWater: t.high + 1,
        });
        expect(await logEnd(cp, t.tenant)).toBe(t.high + 1);
      }
      // The lines after the account's are those --tenant gives, the tenant aside.
      const rest = (out: string, tenant: string) =>
        out
          .split("\n")
          .filter((l) => !l.startsWith("The account "))
          .join("\n")
          .replaceAll(tenant, "<tenant>");
      expect(rest(a.out, byName.tenant)).toBe(rest(b.out, byId.tenant));
    },
    T,
  );

  it(
    "a disabled account's tenant is restored all the same",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const t = await putBackAccount("eli");
      await disableLocalUser(accounts, { name: "eli" });
      const r = await restore(["--user", "eli"], { db: c.db });
      expect(r.code).toBe(0);
      expect(await cp.anchors.read(t.tenant)).toMatchObject({ restoreCount: 1 });
    },
    T,
  );

  let bystanders = 0;
  it.each([
    ["nobody"],
    // Names no account can have: no account, as server user disable finds none.
    ["Alex"],
    ["a".repeat(65)],
    [".dot"],
  ])(
    "no account named %j: 4, nothing done",
    async (name) => {
      const cp = c.cp as ServerControlPlane;
      const t = await putBackAccount(`bystander${++bystanders}`);
      const r = await restore(["--user", name], { db: c.db });
      expect(r.code).toBe(4);
      expect(r.err).toContain("there is no account named");
      expect(await cp.anchors.read(t.tenant)).toMatchObject({ restoreCount: 0 });
    },
    T,
  );

  it(
    "an account whose tenant is registered and not made (an add that stopped): 5, the add to finish it told",
    async () => {
      const cp = c.cp as ServerControlPlane;
      const failing: Backend = {
        open: () => Promise.reject(new Error("the cell is down")),
      };
      await expect(
        addLocalUser(accounts, {
          control: cp,
          backend: failing,
          name: "gus",
          password: PASSWORD,
          cell: CELL,
          cells: new Set([CELL]),
          now: NOW,
        }),
      ).rejects.toThrow();
      const r = await restore(["--user", "gus"], { db: c.db });
      expect(r.code).toBe(5);
      expect(r.err).toContain("is not made yet");
      expect(r.err).toContain("saveslot server user add gus");
    },
    T,
  );

  it(
    "an account with no tenant registered at all: 5, the same",
    async () => {
      await c.store.write((tx) =>
        tx.query(
          "INSERT INTO accounts (id, name, password_hash, state) VALUES ($1, 'hal', 'x', 'active')",
          [`u_${"9".repeat(26)}`],
        ),
      );
      const r = await restore(["--user", "hal"], { db: c.db });
      expect(r.code).toBe(5);
      expect(r.err).toContain("is not made yet");
    },
    T,
  );

  it("the external login configured: 5, the control database not opened", async () => {
    const r = await restore(["--user", "alex"], {
      env: {
        ...env,
        SAVESLOT_IDENTITY_ISSUER: "https://platform.example",
        SAVESLOT_IDENTITY_LOGIN_URL: "https://platform.example/login",
        SAVESLOT_IDENTITY_KEYS_FILE: join(root, "platform-keys.json"),
      },
    });
    expect(r.code).toBe(5);
    expect(r.err).toContain("--tenant <tenant>");
    expect(r.opened).toBe(0);
  });

  it(
    "a control database without the local accounts' tables: 5, none made",
    async () => {
      const bare = await controlDb();
      const r = await restore(["--user", "alex"], { db: bare.db });
      expect(r.code).toBe(5);
      const made = await bare.store.read(
        async (tx) =>
          (await tx.query<{ a: string | null }>("SELECT to_regclass('accounts')::text AS a"))
            .rows[0]?.a ?? null,
      );
      expect(made).toBeNull();
    },
    T,
  );
});

// PGlite has one connection to a database: another holder of the lock exists on PostgreSQL only.
describe.skipIf(TEST_BACKEND !== "postgres")("saveslot server restore: a server running", () => {
  it(
    "while a server holds the lock: 7, nothing done; the command's own lock released after it",
    async () => {
      const c = await controlDb();
      const cp = c.cp as ServerControlPlane;
      const { tenant } = await putBack(c);
      const other = await secondConnection(c.dir);
      const tryLock = () =>
        other.write(async (tx) => {
          const r = await tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
            SERVER_LOCK.toString(),
          ]);
          return r.rows[0]?.got === true;
        });
      const unlock = () =>
        other.write((tx) => tx.query("SELECT pg_advisory_unlock($1)", [SERVER_LOCK.toString()]));
      try {
        expect(await tryLock()).toBe(true);
        const held = await restore(["--tenant", tenant], { db: c.db });
        expect(held.code).toBe(7);
        expect(held.err).toContain("stop it first");
        expect(await cp.anchors.read(tenant)).toMatchObject({ restoreCount: 0 });
        // By an account's name the same: nothing looked up, nothing done.
        const byName = await restore(["--user", "alex"], { db: c.db });
        expect(byName.code).toBe(7);
        expect(byName.err).toContain("stop it first");
        await unlock();
        const r = await restore(["--tenant", tenant], { db: c.db });
        expect(r.code).toBe(0);
        // Released when it ended: a server could start now.
        expect(await tryLock()).toBe(true);
        await unlock();
      } finally {
        await other.close();
      }
    },
    T,
  );
});
