// The operations around a whole slot's deletion, as the service wires them (04-contract section 17;
// 04-contract-types §8.8–8.10, §9; 05-surfaces §14 `GET /v1/deletions/{id}`; 07-scope-v1 §7): the
// caller first, then the switch (`wholeSlotDeletion`), then the request, then the kind of the ID.
// The kernel's operations are a stand-in here (its own come with #168's step 4): what the service
// asks of it, and that it passes on what it answers. Fictional IDs.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  authenticate,
  ContractError,
  Credentials,
  CursorKeys,
  closeLocalTenant,
  type DeletionKind,
  initLocalHome,
  kernelCall,
  type LocalTenant,
  localServedTenant,
  type Operation,
  openLocalTenant,
  type Principal,
  runOperation,
  type SlotDeletionKernel,
  sessionFile,
} from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { slotDeletionEntriesForTests } from "../../store-pglite/src/testing/slot-deletion-entries.fixture.ts";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-calls-"));
const home = join(root, "home");
const NOW = "2026-12-01T09:00:00.000Z";
const SLOT_DELETION = `pi_${"8".repeat(16)}`;
const PRIVACY_DELETION = `pi_${"7".repeat(16)}`;
const NO_DELETION = `pi_${"6".repeat(16)}`;
let t: LocalTenant;
let credentials: Credentials;
let cursors: CursorKeys;
let user: Principal;
let desk: Principal;

/** A stand-in kernel: the kinds it knows, and what each operation was asked. */
function standIn() {
  const asked: Array<[string, unknown]> = [];
  /** The IDs whose kind was looked up. */
  const looked: string[] = [];
  const kinds: Record<string, DeletionKind> = {
    [SLOT_DELETION]: "slot",
    [PRIVACY_DELETION]: "privacy",
  };
  const kernel: SlotDeletionKernel = {
    kindOf: async (_s, _c, id) => {
      looked.push(id);
      return kinds[id];
    },
    cancel: async (_s, _c, p) => {
      asked.push(["cancel", p]);
      return { cancelled: p.deletion };
    },
    status: async (_s, _c, p) => {
      asked.push(["status", p]);
      return { kind: "slot", deletion: p.deletion };
    },
    list: async (_s, _c, p) => {
      asked.push(["list", p]);
      return { deletions: [] };
    },
  };
  return { kernel, asked, looked };
}

/** Calls `operation` as `who`; the result, or the refusal as `{refused, ...detail}`. */
async function call(
  who: Principal,
  operation: Operation,
  body: unknown,
  o: { open?: boolean; kernel?: SlotDeletionKernel; onlyType?: string } = {},
): Promise<Record<string, unknown>> {
  try {
    const c = kernelCall({
      principal: who,
      tenant: t,
      operation,
      body,
      now: NOW,
      windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
      cursors,
    });
    return (await runOperation({
      tenant: localServedTenant(t, credentials),
      cursors,
      operation,
      call: c,
      warn: () => {},
      ...(o.open === true ? { wholeSlotDeletion: true as const } : {}),
      ...(o.kernel !== undefined ? { slotDeletions: o.kernel } : {}),
      ...(o.onlyType !== undefined ? { onlyType: o.onlyType } : {}),
    })) as Record<string, unknown>;
  } catch (e) {
    if (e instanceof ContractError) return { refused: e.code, ...e.detail };
    throw e;
  }
}

/** `GET /v1/deletions/{id}`: `pending` for a deletion item only, by the kind of the ID first. */
const status = (who: Principal, id: string, o: { open?: boolean; kernel?: SlotDeletionKernel }) =>
  call(who, "pending", { id }, { ...o, onlyType: "deletion" });

async function principal(token: string): Promise<Principal> {
  const p = await authenticate({ credentials, tenant: t, authorization: `Bearer ${token}` });
  if (!("kind" in p)) throw new Error(p.reason);
  return p;
}

beforeAll(async () => {
  await initLocalHome({ home, backend: testBackend(), lock: osFileLock, now: NOW });
  const r = await openLocalTenant({ home, backend: testBackend() });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  credentials = await Credentials.load(home);
  cursors = await CursorKeys.open(home);
  user = await principal(readFileSync(sessionFile(home), "utf8").trim());
  const issued = await call(user, "connections.issue", {
    name: "desk",
    scopes: ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.delete"],
  });
  desk = await principal(issued["token"] as string);
}, T);
afterAll(async () => {
  await closeLocalTenant(t);
  rmSync(root, { recursive: true, force: true });
}, T);

describe("not in this version (07-scope-v1 §7): the caller first, then the switch", () => {
  it(
    "cancel and list: a connection insufficient_scope (user_session), the user not_in_this_version, the kernel not asked",
    async () => {
      const { kernel, asked } = standIn();
      for (const [op, body] of [
        ["slots.cancel_deletion", { deletion: SLOT_DELETION }],
        ["slots.list_deletions", { kind: "slot" }],
      ] as const) {
        expect(await call(desk, op, body, { kernel })).toEqual({
          refused: "insufficient_scope",
          required_scope: "user_session",
        });
        expect(await call(user, op, body, { kernel })).toEqual({
          refused: "not_in_this_version",
          reason: "operation",
        });
        // Before the request is looked at: a malformed one is answered alike.
        expect(await call(user, op, { nonsense: true }, { kernel })).toEqual({
          refused: "not_in_this_version",
          reason: "operation",
        });
      }
      expect(asked).toEqual([]);
    },
    T,
  );

  it(
    "status of a whole slot's deletion: the user not_in_this_version; a connection the not_found of an ID that is no deletion, switch or no switch",
    async () => {
      const { kernel, asked, looked } = standIn();
      expect(await status(user, SLOT_DELETION, { kernel })).toEqual({
        refused: "not_in_this_version",
        reason: "operation",
      });
      const none = await status(desk, NO_DELETION, { kernel });
      expect(none).toMatchObject({ refused: "not_found", reason: "item" });
      looked.length = 0;
      for (const open of [false, true]) {
        expect(await status(desk, SLOT_DELETION, { kernel, open })).toEqual(none);
      }
      expect(asked).toEqual([]);
      // Its kind not even looked up: the item path answers it, as it answers an absent ID.
      expect(looked).toEqual([]);
    },
    T,
  );
});

describe("the switch on: the request, then the kind of the ID", () => {
  it(
    "cancel: deletion required, of an item's shape, nothing else; a privacy deletion's ID not_found (deletion) naming resolve_cancel; one that is no deletion not_found (deletion)",
    async () => {
      const { kernel, asked } = standIn();
      const cancel = (body: unknown) =>
        call(user, "slots.cancel_deletion", body, { open: true, kernel });
      expect(await cancel({})).toMatchObject({
        refused: "invalid_argument",
        reason: "missing",
        param: "deletion",
      });
      for (const deletion of ["ledger", `s_${"8".repeat(16)}`, 7])
        expect(await cancel({ deletion })).toMatchObject({
          refused: "invalid_argument",
          reason: "malformed",
          param: "deletion",
        });
      expect(await cancel({ deletion: SLOT_DELETION, slot: "ledger" })).toMatchObject({
        refused: "invalid_argument",
        param: "slot",
      });
      // A request body, which the route hands on as `body` (it takes none): refused, not dropped.
      expect(
        await cancel({ deletion: SLOT_DELETION, body: { deletion: SLOT_DELETION } }),
      ).toMatchObject({
        refused: "invalid_argument",
        param: "body",
      });
      expect(await cancel({ deletion: PRIVACY_DELETION })).toEqual({
        refused: "not_found",
        reason: "deletion",
        param: "deletion",
        use: "resolve_cancel",
      });
      expect(await cancel({ deletion: NO_DELETION })).toEqual({
        refused: "not_found",
        reason: "deletion",
        param: "deletion",
      });
      expect(asked).toEqual([]);
      expect(await cancel({ deletion: SLOT_DELETION })).toEqual({ cancelled: SLOT_DELETION });
      expect(asked).toEqual([["cancel", { deletion: SLOT_DELETION }]]);
    },
    T,
  );

  it(
    "list: kind required and slot, state one of three; what is given passed on",
    async () => {
      const { kernel, asked } = standIn();
      const list = (body: unknown) =>
        call(user, "slots.list_deletions", body, { open: true, kernel });
      expect(await list({})).toMatchObject({
        refused: "invalid_argument",
        reason: "missing",
        param: "kind",
      });
      expect(await list({ kind: "privacy" })).toMatchObject({
        refused: "invalid_argument",
        reason: "malformed",
        param: "kind",
      });
      expect(await list({ kind: "slot", state: "open" })).toMatchObject({
        refused: "invalid_argument",
        reason: "malformed",
        param: "state",
      });
      expect(asked).toEqual([]);
      expect(await list({ kind: "slot", state: "pending", limit: 5 })).toEqual({ deletions: [] });
      expect(asked).toEqual([["list", { kind: "slot", state: "pending", limit: 5 }]]);
    },
    T,
  );

  it(
    "status: a whole slot's deletion asked of the kernel for the user; a privacy deletion's ID read as a deletion item, as before",
    async () => {
      const { kernel, asked } = standIn();
      expect(await status(user, SLOT_DELETION, { kernel, open: true })).toEqual({
        kind: "slot",
        deletion: SLOT_DELETION,
      });
      expect(asked).toEqual([["status", { deletion: SLOT_DELETION }]]);
      // Not a whole slot's: the item path, which finds no item of that ID in this tenant.
      expect(await status(user, PRIVACY_DELETION, { kernel, open: true })).toMatchObject({
        refused: "not_found",
        reason: "item",
      });
      expect(asked).toHaveLength(1);
    },
    T,
  );

  it(
    "the kernel's own: an ID in no deletion is not_found (deletion); the list, not built yet, the kernel's not_in_this_version",
    async () => {
      expect(
        await call(user, "slots.cancel_deletion", { deletion: SLOT_DELETION }, { open: true }),
      ).toEqual({ refused: "not_found", reason: "deletion", param: "deletion" });
      expect(
        await call(user, "slots.list_deletions", { kind: "slot" }, { open: true }),
      ).toMatchObject({ refused: "not_in_this_version", reason: "operation" });
    },
    T,
  );
});

// A real whole slot's deletion (a `deletions` row of kind `slot`), asked about by connections: the
// answer of an ID no deletion has, byte for byte (05-surfaces §14; 04-contract
// «slots.deletion_status»), whether the slot is in the connection's range or not.
describe("a whole slot's deletion that exists, asked about by a connection", () => {
  let was = false;
  beforeAll(() => {
    was = slotDeletionEntriesForTests(true);
  });
  afterAll(() => {
    slotDeletionEntriesForTests(was);
  });

  /** The whole refusal as a surface writes it: its code, its message and its details. */
  async function refusal(who: Principal, id: string): Promise<string> {
    try {
      const c = kernelCall({
        principal: who,
        tenant: t,
        operation: "pending",
        body: { id },
        now: NOW,
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        cursors,
      });
      await runOperation({
        tenant: localServedTenant(t, credentials),
        cursors,
        operation: "pending",
        call: c,
        warn: () => {},
        onlyType: "deletion",
      });
    } catch (e) {
      if (e instanceof ContractError)
        return JSON.stringify({ code: e.code, message: e.message, ...e.detail });
      throw e;
    }
    throw new Error("answered");
  }

  it(
    "in its range, out of it, or every slot: the not_found of an ID no deletion has, byte for byte",
    async () => {
      const table = (name: string) => ({
        name,
        kind: "base",
        description: "one row per thing",
        time: { type: "none" },
        fields: [{ name: "what", type: "text", required: true, description: "what it is" }],
      });
      for (const slot of ["Pantry", "Cellar"]) {
        await call(user, "schema_draft", {
          document: { slot, base_version: null, timezone: "UTC", tables: [table("things")] },
        });
      }
      const idOf = async (name: string) =>
        t.store.read(
          async (tx) =>
            (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name])).rows[0]
              ?.id as string,
        );
      const pantry = await idOf("Pantry");
      const cellar = await idOf("Cellar");
      const connection = async (name: string, slots?: string[]) =>
        principal(
          (
            await call(user, "connections.issue", {
              name,
              scopes: ["saveslot.read", "saveslot.write"],
              ...(slots !== undefined ? { slots } : {}),
            })
          )["token"] as string,
        );
      // Issued before the confirmation: a frozen slot is out of every range from then on.
      const askers = [
        desk,
        await connection("pantry-only", ["Pantry"]),
        await connection("cellar-only", ["Cellar"]),
      ];
      const open = { open: true };
      const preview = await call(user, "deletion_preview", { kind: "slot", slot_id: pantry }, open);
      const receipt = await call(user, "delete", { confirm: preview["confirm"] }, open);
      const deletion = (receipt["deletion"] as { id: string }).id;
      expect(deletion).toMatch(/^pi_/);
      for (const who of askers) {
        const none = await refusal(who, NO_DELETION);
        expect(JSON.parse(none)).toMatchObject({ code: "not_found", reason: "item" });
        expect(await refusal(who, deletion)).toBe(none);
      }
      expect(cellar).toMatch(/^sl_/);
    },
    T,
  );
});

// `delete` with `immediate` (04-contract «delete»; 03-deletion «Deleting a whole slot», "Immediately"):
// the switch on, the service hands it to the kernel's confirmation as it is (#168 step 5; the kernel
// refuses it in this version, naming it); a value other than `true` refused by the service.
describe("delete with immediate, the switch on: handed to the kernel", () => {
  let was2 = false;
  beforeAll(() => {
    was2 = slotDeletionEntriesForTests(true);
  });
  afterAll(() => {
    slotDeletionEntriesForTests(was2);
  });

  it(
    "immediate: true reaches the kernel's confirmation, which carries it out at once; another value is malformed",
    async () => {
      const table = {
        name: "items",
        kind: "base",
        description: "one row per item",
        time: { type: "none" },
        fields: [{ name: "what", type: "text", required: true, description: "what it is" }],
      };
      await call(user, "schema_draft", {
        document: { slot: "Shelf", base_version: null, timezone: "UTC", tables: [table] },
      });
      const shelf = await t.store.read(
        async (tx) =>
          (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'Shelf'")).rows[0]
            ?.id as string,
      );
      const open = { open: true };
      const preview = await call(user, "deletion_preview", { kind: "slot", slot_id: shelf }, open);
      expect(
        await call(user, "delete", { confirm: preview["confirm"], immediate: "yes" }, open),
      ).toMatchObject({ refused: "invalid_argument", reason: "malformed", param: "immediate" });
      // Without the switch: refused before the kernel, as in this version.
      expect(
        await call(user, "delete", { confirm: preview["confirm"], immediate: true }),
      ).toMatchObject({
        refused: "not_in_this_version",
        param: "immediate",
      });
      // With it: confirmed and carried out at once (03-deletion «Deleting a whole slot»,
      // "Immediately"): no grace period to cancel in, the slot's name cleared with it.
      const done = await call(
        user,
        "delete",
        { confirm: preview["confirm"], immediate: true },
        open,
      );
      expect(done).toMatchObject({ kind: "slot", execution: "executed", slot: { slot_id: shelf } });
      expect((done["slot"] as Record<string, unknown>)["name"]).toBeUndefined();
      expect((done["deletion"] as Record<string, unknown>)["cancel_with"]).toBeUndefined();
      expect(
        await t.store.read(
          async (tx) => (await tx.query("SELECT 1 FROM slots WHERE id = $1", [shelf])).rows,
        ),
      ).toEqual([]);
    },
    T,
  );
});
