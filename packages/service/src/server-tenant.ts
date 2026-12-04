// A tenant of the server mode created (docs/zh-CN/spec/02-architecture.md §5 «The tenant directory», §8 «Tenant storage»,
// §9): registered as `creating` in the control plane, its database made and its genesis written,
// then `active`. Each step looks at what is there first, so a creation stopped at any point is
// finished by calling it again; an owner with a tenant gets that tenant. The cell is checked against
// the deployment's before anything is registered, and a creation stopped in one cell is not taken up
// in another: the registration's cell and database cannot be changed afterwards. The control plane
// holds no storage backend: this flow does.
//
// Two creations for one owner in this process take turns: the second finds the first's tenant.
// Creations of different owners take turns too, one at a time in a process, so that a process
// holds at most one connection to a tenant's database being created (02-architecture §7 «Connection»,
// the connection budget); one waiting longer than CREATION_WAIT_MS is refused with `busy`. Two
// processes meet at the owner's unique row: both get the same tenant. The steps after the
// registration are taken under the tenant's holder lock (§5 «Creating a tenant»): another process creating it,
// or a whole tenant's deletion starting, holds it, and this one is refused `busy` meanwhile. The
// registration locks the owner's account shared first: an account a deletion removed since it was
// read gets no tenant. A tenant frozen by a deletion (`deleting`, `purging`) is not created, nor
// anything made for it (`tenant_frozen`); one whose deletion waits to be confirmed is treated as
// the state it had before (§9 «Deleting a whole tenant (server mode)»).

import {
  createOpsContext,
  createTenant,
  randomCrockford,
  readTail,
  type StorageBackend,
} from "@fluxvita/saveslot-kernel";
import {
  isFrozen,
  type ServerControl,
  type TenantEntry,
  type TenantId,
  type UserId,
} from "./control-plane.ts";
import type { ImportHolders } from "./import-holders.ts";

/** A tenant's database: its ID in lower case (`tn_` and 26 characters, a name PostgreSQL takes). */
export const databaseOf = (tenant: TenantId): string => tenant.toLowerCase();

/**
 * Why a tenant was not created:
 * - `unknown_cell`: the cell asked for is not one of the deployment's; nothing was registered.
 * - `cell_mismatch`: the owner's tenant is still being created, registered in another cell.
 * - `busy`: another tenant was being created in this process for longer than CREATION_WAIT_MS,
 *   or another process (a creation, a deletion starting) holds the tenant; nothing was done for
 *   this one: try again shortly.
 * - `tenant_frozen`: the owner's tenant is being deleted (`deleting`, `purging`); nothing made. A
 *   sign-in answers it as a disabled account (02-architecture §12 «Web login and the freeze»).
 * - `no_account`: the owner's account is not there (deleted meanwhile); nothing registered.
 */
export type ServerTenantErrorCode =
  | "unknown_cell"
  | "cell_mismatch"
  | "busy"
  | "tenant_frozen"
  | "no_account";

/**
 * Whether a tenant's creation was refused for waiting past its turn: this process's creations
 * (`busy`), or the cell's maintenance database (the PostgreSQL backend's `maintenance_busy`, read
 * by its code: this package does not depend on that backend). Either is a retry in a moment.
 */
export function creatingBusy(e: unknown): boolean {
  if (e instanceof ServerTenantError) return e.code === "busy";
  return (e as { code?: unknown } | null)?.code === "maintenance_busy";
}

/** How long a creation waits for its turn among this process's creations. */
export const CREATION_WAIT_MS = 5_000;

/** Tests only: the wait, in place of CREATION_WAIT_MS. */
export const creationForTests = { waitMs: undefined as number | undefined };

let creating = false;
const creations: { go: () => void; timer: ReturnType<typeof setTimeout> }[] = [];

/** Runs `fn` with this process's one turn at creating a tenant. */
async function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  if (creating || creations.length > 0) {
    await new Promise<void>((go, refuse) => {
      const waiter = {
        go,
        timer: setTimeout(() => {
          const i = creations.indexOf(waiter);
          if (i >= 0) creations.splice(i, 1);
          refuse(
            new ServerTenantError(
              "busy",
              "another tenant is being created in this process: try again shortly",
            ),
          );
        }, creationForTests.waitMs ?? CREATION_WAIT_MS),
      };
      creations.push(waiter);
    });
  } else {
    creating = true;
  }
  try {
    return await fn();
  } finally {
    const next = creations.shift();
    if (next === undefined) creating = false;
    else {
      clearTimeout(next.timer);
      next.go();
    }
  }
}

export class ServerTenantError extends Error {
  override readonly name = "ServerTenantError";
  readonly code: ServerTenantErrorCode;
  constructor(code: ServerTenantErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const inProgress = new WeakMap<ServerControl, Map<UserId, Promise<TenantEntry>>>();

export function createServerTenant(o: {
  readonly control: ServerControl;
  readonly backend: StorageBackend;
  readonly owner: UserId;
  /** The cell the tenant's database is made in; one of `cells`. */
  readonly cell: string;
  /** The cells this deployment has (its configuration's), the ones `backend` can open. */
  readonly cells: ReadonlySet<string>;
  readonly now: string;
  /**
   * The tenants' holder locks: the steps after the registration are taken under the tenant's.
   * Absent: none taken (a process with no other, as in tests).
   */
  readonly holders?: ImportHolders;
  /** The owner's account, locked shared as the tenant is registered. Absent: not checked (tests). */
  readonly account?: "local" | "external";
}): Promise<TenantEntry> {
  let byOwner = inProgress.get(o.control);
  if (byOwner === undefined) {
    byOwner = new Map();
    inProgress.set(o.control, byOwner);
  }
  const running = byOwner.get(o.owner);
  if (running !== undefined) return running;
  const p = inTurn(() => create(o)).finally(() => byOwner.delete(o.owner));
  byOwner.set(o.owner, p);
  return p;
}

async function create(o: {
  readonly control: ServerControl;
  readonly backend: StorageBackend;
  readonly owner: UserId;
  readonly cell: string;
  readonly cells: ReadonlySet<string>;
  readonly now: string;
  readonly holders?: ImportHolders;
  readonly account?: "local" | "external";
}): Promise<TenantEntry> {
  let entry = await o.control.tenantOf(o.owner);
  if (entry !== undefined) {
    const done = settled(entry);
    if (done !== undefined) return done;
  }
  if (!o.cells.has(o.cell)) {
    throw new ServerTenantError("unknown_cell", `the deployment has no cell named ${o.cell}`);
  }
  if (entry === undefined) {
    const id = `tn_${randomCrockford(26)}` as TenantId;
    try {
      entry = await o.control.registerTenant({
        id,
        owner: o.owner,
        ref: { kind: "postgres", cell: o.cell, database: databaseOf(id) },
        ...(o.account === undefined ? {} : { account: o.account }),
      });
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code === "no_account") {
        throw new ServerTenantError("no_account", "the owner's account is not there");
      }
      throw e;
    }
  }
  {
    const done = settled(entry);
    if (done !== undefined) return done;
  }
  // Found, or registered by another process meanwhile: its cell is the one it stays in.
  if (entry.ref.kind === "postgres" && entry.ref.cell !== o.cell) {
    throw new ServerTenantError(
      "cell_mismatch",
      `the owner's tenant is being created in cell ${entry.ref.cell}, not ${o.cell}`,
    );
  }
  const hold = o.holders === undefined ? undefined : await o.holders.take(entry.id);
  if (o.holders !== undefined && hold === undefined) {
    throw new ServerTenantError("busy", "the tenant is being created elsewhere: try again shortly");
  }
  try {
    // Looked at again under the lock, before each step (§5 «Creating a tenant»).
    const again = async (): Promise<TenantEntry | undefined> => {
      const now = await o.control.tenant(entry.id);
      if (now === undefined) {
        throw new ServerTenantError("no_account", "the owner's tenant is gone");
      }
      return settled(now);
    };
    {
      const done = await again();
      if (done !== undefined) return done;
    }
    const ref = entry.ref;
    const id = entry.id;
    // Made if it is not there; the genesis written if the log is empty.
    const store = await o.backend.open(ref, { create: true });
    try {
      if ((await store.read((tx) => readTail(tx))) === undefined) {
        // Another process may write the genesis between the read and this write: the write checks
        // the log empty under the tenant's lock and refuses, and then the log holds the other's
        // genesis, which is this tenant's as much (02-architecture §9). A refusal is taken for that
        // only when the storage now records this tenant (its genesis written for this ID); anything
        // else is a failure.
        await createTenant(
          store,
          createOpsContext({
            tenant: id,
            actor: o.owner,
            trigger: null,
            task: null,
            visibility: { kind: "all" },
            idempotency_key_window: 0,
            idempotency_window: 0,
            now: o.now,
            confirmation: null,
          }),
        ).catch(async (e: unknown) => {
          const recorded = await store.read(async (tx) => {
            if ((await readTail(tx)) === undefined) return undefined;
            const r = await tx.query<{ value: string }>(
              "SELECT value FROM meta WHERE key = 'tenant_id'",
            );
            return r.rows[0]?.value;
          });
          if (recorded !== id) throw e;
        });
      }
    } finally {
      await store.close();
    }
    {
      const done = await again();
      if (done !== undefined) return done;
    }
    await o.control.activateTenant(id);
    return { ...entry, state: "active" };
  } finally {
    await hold?.release();
  }
}

/**
 * The tenant as it is when there is nothing to create: an active one (or one whose deletion waits
 * to be confirmed and was active before); a frozen one refused. Undefined: still to be created.
 */
function settled(e: TenantEntry): TenantEntry | undefined {
  if (isFrozen(e)) {
    throw new ServerTenantError("tenant_frozen", "the owner's tenant is being deleted");
  }
  return e.state === "active" ? e : undefined;
}
