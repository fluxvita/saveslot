// Giving the access an accepted invitation is for, and ending it when the invitation is withdrawn
// (02-architecture §9 «Inviting and confirming»): what writes in two databases, the control
// database's and the tenant's, with no transaction in common.
//
// A confirmation keeps the tenant open throughout, and makes its first step on a connection to the
// control database of its own: with the transaction open it reads the tenant, whose queue may be
// at work on something that waits for the connection everything else shares. For the same reason
// that reading has a limit, and nothing here opens a tenant with a transaction open.
//
// None of it may be called inside a use of the tenant: when the tenant's database was swapped, the
// pool closes the old one first, which waits for that very use to end.
//
// Whatever step a crash comes at, the result is on the side of no access: the kind's row in the
// control database without a result in the tenant, or a result without the row, gives none.

import type { ErrorReason } from "@fluxvita/saveslot-contract";
import type { ReadTx, Tx } from "@fluxvita/saveslot-kernel";
import { ContractError } from "./contract-error.ts";
import type { TenantEntry, TenantId, UserId } from "./control-plane.ts";
import type { InvitationKind } from "./invitation-tables.ts";
import {
  type AccessKind,
  type AccessKinds,
  acceptanceOf,
  accountActive,
  CLOCK,
  INVITATION_COLUMNS,
  type Invitation,
  type InvitationRow,
  type Invitations,
  invitationOf,
  lockAccess,
} from "./invitations.ts";
import type { ControlDb } from "./server-control-plane.ts";
import type { OpenTenant, TenantPool } from "./tenant-pool.ts";

/** How long step 1 waits for what it reads of the tenant, all of it together. */
export const TENANT_READ_WAIT_MS = 5_000;
/** How long a confirmation waits for the one before it to give back the connection of step 1. */
export const CONFIRM_TURN_WAIT_MS = 5_000;
/** How often step 1 starts over when who accepted or the tenant's database changed under it. */
const TRIES = 5;
/**
 * How long past an invitation's time a step 2 begun before it may still be writing, with a wide
 * margin: until then one stopped half way is not settled, and one whose result is not in the tenant
 * keeps its mark. Without it, who confirmed in time would be told it was withdrawn.
 */
const SETTLED_AFTER = `expires_at::timestamptz <= clock_timestamp() - interval '1 hour'`;
/** The first wait before the scan looks again for a result the tenant did not have, and the longest. */
const LOOK_AGAIN_MS = 10 * 60_000;
const LOOK_AGAIN_MOST_MS = 6 * 3_600_000;
/** How long a row is kept after the invitation's time ran out. */
const KEPT_DAYS = 30;

export interface InvitationAccessDeps {
  readonly db: ControlDb;
  /**
   * Another connection to the control database, for step 1 of a confirmation: one at a time in a
   * process, which the connection budget counts (06-cli §4.1 «Server mode configuration»).
   */
  readonly connect: () => Promise<Pick<ControlDb, "write"> & { close(): Promise<void> }>;
  readonly control: { tenant(id: TenantId): Promise<TenantEntry | undefined> };
  readonly pool: Pick<TenantPool, "use">;
  readonly kinds: AccessKinds;
  readonly invitations: Pick<Invitations, "list" | "withdraw">;
  readonly tenantReadWaitMs?: number;
  readonly turnWaitMs?: number;
}

export interface Confirmed {
  readonly invitation: Invitation;
  readonly user: UserId;
  readonly resultId: string;
}

/** What the listing gives for one that somebody accepted, besides the invitation. */
export interface ListedInvitation {
  readonly invitation: Invitation;
  /** What the confirmation is to carry back; absent when the tenant could not be opened. */
  readonly acceptance?: string;
}

const invalid = (
  reason: ErrorReason<"invalid_argument">,
  message: string,
  more: Record<string, string> = {},
) => new ContractError("invalid_argument", message, { reason, ...more });
const unavailable = () =>
  new ContractError("unavailable", "the tenant cannot be read now", { retry_after: 1 });

/** Step 1 found that it was not looking at what it locked: it starts over. */
class StartOver extends Error {
  override readonly name = "StartOver";
}

export class InvitationAccess {
  readonly #d: InvitationAccessDeps;
  /** Ends when the last confirmation in line has given back its connection. */
  #last: Promise<void> = Promise.resolve();
  /** Marked results the tenant did not have: when to look again, so as not to keep it open. */
  readonly #later = new Map<string, { readonly at: number; readonly wait: number }>();
  constructor(deps: InvitationAccessDeps) {
    this.#d = deps;
  }

  #kind(kind: InvitationKind): AccessKind {
    const k = this.#d.kinds[kind];
    if (k === undefined) throw new Error(`no kind ${kind} of access is defined`);
    return k;
  }

  async #read(tenant: TenantId, id: string): Promise<Invitation | undefined> {
    const r = await this.#d.db.read((tx) =>
      tx.query<InvitationRow>(
        `SELECT ${INVITATION_COLUMNS} FROM invitations WHERE tenant = $1 AND id = $2`,
        [tenant, id],
      ),
    );
    return r.rows[0] === undefined ? undefined : invitationOf(r.rows[0]);
  }

  // ---- confirming --------------------------------------------------------------------------------

  /**
   * Refuses what `confirm` would refuse now, for one asked for in a browser and confirmed elsewhere
   * later (13-web-viewer/08-reverification «3.1 Initiating»), and one confirmed already. Nothing is
   * locked or written: `confirm` judges it all again.
   */
  async check(o: {
    readonly tenant: TenantId;
    readonly id: string;
    readonly acceptance: string;
    /** What it covers now, when the caller has worked it out. */
    readonly covers?: unknown;
  }): Promise<void> {
    const i = await this.#read(o.tenant, o.id);
    if (i === undefined) throw notFound();
    const kind = this.#kind(i.kind);
    const user = i.acceptedBy;
    const { active, tenants } = await this.#d.db.read(async (tx) => ({
      active: user !== undefined && (await accountActive(tx, user, "")),
      tenants: await tenantsOf(tx, i.tenant, user, ""),
    }));
    const done = await this.#d.pool.use(o.tenant, async (t) =>
      this.#judge(
        {
          // Each on its own: the tenant is never read with this transaction open.
          control: (fn) => this.#d.db.read(fn),
          ask: this.#asking(t),
        },
        kind,
        i,
        {
          active,
          tenants,
          covers: o.covers ?? (user === undefined ? undefined : await kind.tenant.covers(t, i)),
          acceptance: o.acceptance,
        },
      ),
    );
    if (done !== undefined) throw used();
  }

  /** Confirms who accepted: from here they have the access. Sent again, the same answer. */
  async confirm(o: {
    readonly tenant: TenantId;
    readonly id: string;
    readonly acceptance: string;
  }): Promise<Confirmed> {
    for (let i = 0; i < TRIES; i++) {
      // The pool is given the row it was read by, so what it lends is the database named there.
      const entry = await this.#d.control.tenant(o.tenant);
      if (entry === undefined) throw notFound();
      try {
        return await this.#d.pool.use(o.tenant, (t) => this.#confirm(t, entry, o), { entry });
      } catch (e) {
        if (!(e instanceof StartOver)) throw e;
      }
    }
    throw unavailable();
  }

  async #confirm(
    t: OpenTenant,
    entry: TenantEntry,
    o: { readonly tenant: TenantId; readonly id: string; readonly acceptance: string },
  ): Promise<Confirmed> {
    const seen = await this.#read(o.tenant, o.id);
    if (seen === undefined) throw notFound();
    const kind = this.#kind(seen.kind);
    // Worked out with no transaction open; the kind compares it once more when it writes.
    const covers = seen.acceptedBy === undefined ? undefined : await kind.tenant.covers(t, seen);
    const { written, ...done } = await this.#inTurn(async () => {
      const own = await this.#d.connect();
      try {
        return await own.write((tx) => this.#first(tx, t, entry, kind, seen, covers, o.acceptance));
      } finally {
        await own.close();
      }
    });
    if (!written) await this.#second(t, kind, done, covers);
    return done;
  }

  /** Runs `fn` after those that came before; `unavailable` when they take too long. */
  async #inTurn<T>(fn: () => Promise<T>): Promise<T> {
    const before = this.#last;
    const mine = Promise.withResolvers<void>();
    // One that gives up leaves its place, and those after it still wait for the ones before it.
    this.#last = before.then(() => mine.promise);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => {
      timer = setTimeout(() => no(unavailable()), this.#d.turnWaitMs ?? CONFIRM_TURN_WAIT_MS);
    });
    try {
      await Promise.race([before, late]);
      clearTimeout(timer);
      return await fn();
    } finally {
      clearTimeout(timer);
      mine.resolve();
    }
  }

  /** Step 1: the locks, the checks in the specification's order, and the two rows. */
  async #first(
    tx: Tx,
    t: OpenTenant,
    entry: TenantEntry,
    kind: AccessKind,
    seen: Invitation,
    covers: unknown,
    acceptance: string,
  ): Promise<Confirmed & { readonly written: boolean }> {
    const user = seen.acceptedBy;
    // §12 «Lock order»: the account, the directory rows by ID, the invitation, (tenant, user).
    const active = user !== undefined && (await accountActive(tx, user));
    const tenants = await tenantsOf(tx, seen.tenant, user, "FOR SHARE");
    const locked = await tx.query(
      "SELECT 1 FROM invitations WHERE tenant = $1 AND id = $2 FOR UPDATE",
      [seen.tenant, seen.id],
    );
    if (user !== undefined) await lockAccess(tx, seen.tenant, user);
    // Read once more, all of it locked: the time by the clock of now.
    const r = await tx.query<InvitationRow>(
      `SELECT ${INVITATION_COLUMNS} FROM invitations WHERE tenant = $1 AND id = $2`,
      [seen.tenant, seen.id],
    );
    const row = r.rows[0];
    if (locked.rows.length === 0 || row === undefined) throw notFound();
    const i = invitationOf(row);
    const here = ownTenant(tenants, seen.tenant);
    const { ref } = entry;
    if (
      i.acceptedBy !== user ||
      ref.kind !== "postgres" ||
      here.cell !== ref.cell ||
      here.database !== ref.database
    ) {
      throw new StartOver();
    }

    const written = await this.#judge({ control: (fn) => fn(tx), ask: this.#asking(t) }, kind, i, {
      active,
      tenants,
      covers,
      acceptance,
    });
    if (written !== undefined) {
      const { resultId } = written;
      await markWritten(tx, i.id, resultId);
      return { invitation: confirmedOf(i, resultId), user: written.user, resultId, written: true };
    }
    if (user === undefined) throw notAccepted();

    // One stopped half way keeps its ID. Its row is written again: what the kind records in it of
    // the tenant (how often it was restored) may have changed since.
    const resultId = i.resultId ?? kind.newResultId();
    await kind.control.put(tx, i, user, resultId);
    await tx.query("UPDATE invitations SET status = 'used', result_id = $2 WHERE id = $1", [
      i.id,
      resultId,
    ]);
    return { invitation: confirmedOf(i, resultId), user, resultId, written: false };
  }

  /**
   * Whether `i` can be confirmed, refused in the specification's order; what it gave when that is in
   * force already. The one judgement of `check` and of step 1, which reads under its locks.
   */
  async #judge(
    read: {
      /** Reads the control database. */
      readonly control: <T>(fn: (tx: ReadTx) => Promise<T>) => Promise<T>;
      /** Reads the tenant. */
      readonly ask: <T>(fn: (tx: ReadTx) => Promise<T>) => Promise<T>;
    },
    kind: AccessKind,
    i: Invitation,
    o: {
      /** The account that accepted can be used. */
      readonly active: boolean;
      readonly tenants: readonly TenantRow[];
      readonly covers: unknown;
      readonly acceptance: string;
    },
  ): Promise<{ readonly user: UserId; readonly resultId: string } | undefined> {
    const { control, ask } = read;
    const user = i.acceptedBy;
    const here = ownTenant(o.tenants, i.tenant);
    if (i.state === "withdrawn") throw withdrawn();
    if (i.resultId !== undefined) {
      const resultId = i.resultId;
      const has = await control((tx) => kind.control.has(tx, i));
      const state = await ask((tx) => kind.tenant.state(tx, i, resultId));
      if (has && state === "valid" && user !== undefined) return { user, resultId };
      if (!has || state === "ended" || i.state === "used") throw used();
    }
    if (i.state === "expired") throw invalid("invitation_expired", "the invitation has expired");
    if (user === undefined) throw notAccepted();
    if (!o.active || o.tenants.some((x) => x.owner === user && frozen(x.state))) {
      throw invalid("invitee_unavailable", "the account that accepted it cannot be used");
    }
    if (acceptanceOf(i, user, o.covers) !== o.acceptance) {
      throw new ContractError("confirmation_mismatch", "what is confirmed has changed", {
        reason: "changed",
      });
    }
    if (here.owner === user) throw invalid("invitee_is_owner", "the tenant is their own");
    const other = await control((tx) => kind.control.other(tx, i, user));
    if (other !== undefined) {
      if ((await ask((tx) => kind.tenant.state(tx, i, other))) === "valid") {
        throw invalid("already_has_access", "they have this access already");
      }
      const unfinished = await control((tx) =>
        tx.query<{ id: string }>(
          `SELECT id FROM invitations WHERE tenant = $1 AND kind = $2 AND result_id = $3
             AND status = 'used' AND written_at IS NULL`,
          [i.tenant, i.kind, other],
        ),
      );
      if (unfinished.rows[0] !== undefined) {
        throw invalid("invitation_unfinished", "another invitation to them stopped half way", {
          invitation: unfinished.rows[0].id,
        });
      }
    }
    await ask((tx) => kind.tenant.check(tx, i, user));
    return undefined;
  }

  /** Reads of the tenant for a judgement, given up together once their time is over. */
  #asking(t: OpenTenant): <T>(fn: (tx: ReadTx) => Promise<T>) => Promise<T> {
    const until = performance.now() + (this.#d.tenantReadWaitMs ?? TENANT_READ_WAIT_MS);
    return async (fn) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, no) => {
        timer = setTimeout(() => no(unavailable()), Math.max(0, until - performance.now()));
      });
      try {
        return await Promise.race([t.store.read(fn), late]);
      } finally {
        clearTimeout(timer);
      }
    };
  }

  /** Step 2: the result in the tenant, then that it is there; ended when withdrawn meanwhile. */
  async #second(t: OpenTenant, kind: AccessKind, c: Confirmed, covers: unknown): Promise<void> {
    const { invitation: i, user, resultId } = c;
    try {
      await kind.tenant.write(t, i, { user, resultId, covers });
    } catch (e) {
      // Withdrawn while this was under way: the kind may refuse a result that has ended.
      const now = await this.#read(i.tenant, i.id).catch(() => undefined);
      if (now?.state === "withdrawn") {
        // It may have been written all the same, and the mark for it cleared already.
        await this.#end(t, i, resultId).catch(() => {});
        throw withdrawn();
      }
      throw e;
    }
    const done = await this.#record(kind, i, resultId);
    if (done === "recorded") return;
    const now = await this.#read(i.tenant, i.id);
    // Another confirmation of the same result recorded it first.
    if (done === "passed" && now?.state === "used") return;
    await this.#end(t, i, resultId);
    if (now === undefined) throw notFound();
    if (now.state === "withdrawn") throw withdrawn();
    // The kind took the access away before the time was recorded.
    throw invalid("invitation_used", "the access it gave was taken away");
  }

  // ---- withdrawing -------------------------------------------------------------------------------

  /**
   * Withdraws one: no access from the control database's transaction on. Then its result is ended
   * in the tenant; what stops that is told to `failed` and left to the scan, the withdrawal done.
   */
  async withdraw(
    tenant: TenantId,
    id: string,
    failed: (e: unknown) => void = () => {},
  ): Promise<Invitation> {
    const r = await this.#d.invitations.withdraw(tenant, id);
    if (r.endResult) await this.#endIn(r.invitation).catch(failed);
    return r.invitation;
  }

  async #endIn(i: Invitation, background?: true): Promise<"ended" | "absent" | undefined> {
    const resultId = i.resultId;
    if (resultId === undefined) return undefined;
    return await this.#d.pool.use(i.tenant, (t) => this.#end(t, i, resultId), {
      ...(background === undefined ? {} : { internal: background }),
    });
  }

  /**
   * Ends the result, and clears the mark. Not there, the mark stays until {@link SETTLED_AFTER}: a
   * step 2 may be on its way with it.
   */
  async #end(t: OpenTenant, i: Invitation, resultId: string): Promise<"ended" | "absent"> {
    const ended = await this.#kind(i.kind).tenant.end(t, i, resultId);
    await this.#d.db.write((tx) =>
      tx.query(
        `UPDATE invitations SET end_result = false
           WHERE id = $1 AND result_id = $2 AND end_result AND ($3 OR ${SETTLED_AFTER})`,
        [i.id, resultId, ended === "ended"],
      ),
    );
    return ended;
  }

  /**
   * What a kind's own operation takes access away with, a confirmation of it perhaps under way: the
   * result is ended first and the row deleted after, so that stopped in between it leaves a row
   * without a valid result, which the kind clears, and never the other way round.
   *
   * The invitation is read before the tenant is asked. Recorded as written by then, or not there,
   * nothing can still bring the result, and one the tenant does not have is gone for good (it was
   * restored to before it). Stopped half way, step 2 may be bringing it: the invitation is
   * withdrawn, which makes that step end what it writes.
   */
  async takeAway(o: {
    readonly tenant: TenantId;
    readonly kind: InvitationKind;
    readonly resultId: string;
    /** Ends the result in the tenant; `ended` also when it had ended before. */
    readonly end: () => Promise<"ended" | "absent">;
    /** Deletes the row by the result ID, under the lock of (tenant, user). */
    readonly remove: () => Promise<void>;
  }): Promise<void> {
    for (let n = 0; n < TRIES; n++) {
      const r = await this.#d.db.read((tx) =>
        tx.query<InvitationRow>(
          `SELECT ${INVITATION_COLUMNS} FROM invitations
             WHERE tenant = $1 AND kind = $2 AND result_id = $3`,
          [o.tenant, o.kind, o.resultId],
        ),
      );
      const i = r.rows[0] === undefined ? undefined : invitationOf(r.rows[0]);
      const halfWay = i?.state === "stalled" || i?.state === "expired";
      if ((await o.end()) === "ended" || i === undefined || !halfWay) return await o.remove();
      try {
        await this.withdraw(o.tenant, i.id);
        return;
      } catch (e) {
        // Recorded as written since it was read: from the start.
        if ((e as ContractError).detail?.reason !== "invitation_used") throw e;
      }
    }
    throw unavailable();
  }

  // ---- listing -----------------------------------------------------------------------------------

  /**
   * The open ones with what a confirmation is to carry back. One whose result is in the tenant after
   * all has the time recorded and is left out. When the tenant cannot be opened they are given as the
   * control database has them.
   */
  async list(
    tenant: TenantId,
    kind: InvitationKind,
    /**
     * What each covers now, when the caller has worked it out: as the kind's own `covers`. None of
     * one that cannot be confirmed as things stand, which is then given no `acceptance`.
     */
    covers?: (i: Invitation) => unknown,
  ): Promise<readonly ListedInvitation[]> {
    const all = await this.#d.invitations.list(tenant, kind);
    if (!all.some((i) => i.acceptedBy !== undefined || i.resultId !== undefined)) {
      return all.map((invitation) => ({ invitation }));
    }
    const k = this.#kind(kind);
    try {
      return await this.#d.pool.use(tenant, async (t) => {
        const out: ListedInvitation[] = [];
        for (const i of all) {
          const { resultId, acceptedBy } = i;
          if (resultId !== undefined) {
            const state = await t.store.read((tx) => k.tenant.state(tx, i, resultId));
            const done = state === "valid" ? await this.#record(k, i, resultId) : undefined;
            if (done === "recorded") continue;
            // Its access was taken away: the result only holds a place. Failing to end it does not
            // stop the listing; the scan ends it once the invitation is past its time.
            if (done === "no_row") await this.#end(t, i, resultId).catch(() => {});
          }
          const covered = i.state === "accepted" || i.state === "stalled" ? acceptedBy : undefined;
          if (covered === undefined) {
            out.push({ invitation: i });
            continue;
          }
          const of = covers === undefined ? await k.tenant.covers(t, i) : covers(i);
          out.push({
            invitation: i,
            ...(of !== undefined ? { acceptance: acceptanceOf(i, covered, of) } : {}),
          });
        }
        return out;
      });
    } catch (e) {
      if (!cannotOpen(e)) throw e;
      return all.map((invitation) => ({ invitation }));
    }
  }

  /**
   * Records that the result is in the tenant, only while the kind's row is still there: without it
   * there is no access, though the result was valid when it was looked at. "passed" is an
   * invitation not at that step, or, with `skip`, held by another.
   */
  #record(
    k: AccessKind,
    i: Invitation,
    resultId: string,
    o: { readonly skip?: true } = {},
  ): Promise<"recorded" | "no_row" | "passed"> {
    return this.#d.db.write(async (tx) => {
      const r = await tx.query(
        `SELECT 1 FROM invitations WHERE id = $1 FOR UPDATE ${o.skip === true ? "SKIP LOCKED" : ""}`,
        [i.id],
      );
      if (r.rows.length === 0) return "passed";
      if (i.acceptedBy !== undefined) await lockAccess(tx, i.tenant, i.acceptedBy);
      if (!(await k.control.has(tx, i))) return "no_row";
      return (await markWritten(tx, i.id, resultId)) ? "recorded" : "passed";
    });
  }

  // ---- the scan ----------------------------------------------------------------------------------

  /**
   * Ends a result marked for it. One the tenant does not have is looked for again after a wait that
   * doubles, and at once when the mark can be cleared; a tenant that did not open, every round.
   */
  async #endMarked(i: Invitation): Promise<void> {
    const now = Date.now();
    const clearable = now >= Date.parse(i.expiresAt) + 3_600_000;
    const later = this.#later.get(i.id);
    if (later !== undefined && now < later.at && !clearable) return;
    this.#later.delete(i.id);
    if ((await this.#endIn(i, true)) !== "absent" || clearable) return;
    const wait = Math.min((later?.wait ?? LOOK_AGAIN_MS / 2) * 2, LOOK_AGAIN_MOST_MS);
    this.#later.set(i.id, { at: now + wait, wait });
  }

  /**
   * One stopped half way and past its time by {@link SETTLED_AFTER}, which nobody can finish. Its result in the
   * tenant after all: the access was given, and the time is recorded. Not there: withdrawn, as a
   * person would, so that a step 2 still on its way ends what it writes.
   */
  async #settle(i: Invitation): Promise<void> {
    const { resultId } = i;
    if (resultId === undefined) return;
    const k = this.#kind(i.kind);
    const state = await this.#d.pool.use(
      i.tenant,
      (t) => t.store.read((tx) => k.tenant.state(tx, i, resultId)),
      { internal: true },
    );
    if (state === "valid" && (await this.#record(k, i, resultId, { skip: true })) !== "no_row") {
      return;
    }
    await this.#d.db.write(async (tx) => {
      const r = await tx.query(
        `SELECT 1 FROM invitations WHERE id = $1 AND status = 'used' AND result_id = $2
           AND written_at IS NULL FOR UPDATE SKIP LOCKED`,
        [i.id, resultId],
      );
      if (r.rows.length === 0) return;
      if (i.acceptedBy !== undefined) await lockAccess(tx, i.tenant, i.acceptedBy);
      await k.control.remove(tx, i);
      await tx.query(
        `UPDATE invitations SET status = 'withdrawn', account_name = NULL, end_result = true
           WHERE id = $1`,
        [i.id],
      );
    });
  }

  /**
   * One round: the names of those past their time are emptied, those stopped half way and past
   * their time are settled, the results still to be ended are ended, and the rows are deleted `KEPT_DAYS` after their time, but for those not dealt with. What
   * another holds is left for the next round. A failure at one is told and does not stop the others.
   */
  async sweep(failed: (e: unknown, tenant?: TenantId) => void): Promise<void> {
    const step = async (fn: () => Promise<unknown>, tenant?: TenantId) => {
      try {
        await fn();
      } catch (e) {
        failed(e, tenant);
      }
    };
    await step(() =>
      this.#d.db.write((tx) =>
        tx.query(
          `UPDATE invitations SET account_name = NULL WHERE id IN (
             SELECT id FROM invitations WHERE account_name IS NOT NULL AND expires_at <= ${CLOCK}
               FOR UPDATE SKIP LOCKED)`,
        ),
      ),
    );
    // Those the tenant has to be opened for. A frozen one is not: the pool refuses it to the
    // background. A kind this deployment no longer has is left as it is, its rows give nothing here.
    const each = (where: string, fn: (i: Invitation) => Promise<void>) =>
      step(async () => {
        const r = await this.#d.db.read((tx) =>
          tx.query<InvitationRow>(
            `SELECT ${INVITATION_COLUMNS} FROM invitations WHERE ${where} AND tenant NOT IN (
               SELECT id FROM tenants WHERE state IN ('deleting', 'purging')) ORDER BY tenant, id`,
          ),
        );
        for (const i of r.rows.map(invitationOf)) {
          if (this.#d.kinds[i.kind] !== undefined) await step(() => fn(i), i.tenant);
        }
      });
    await each(`status = 'used' AND written_at IS NULL AND ${SETTLED_AFTER}`, (i) =>
      this.#settle(i),
    );
    await each("end_result", (i) => this.#endMarked(i));
    await step(() =>
      this.#d.db.write((tx) =>
        tx.query(
          `DELETE FROM invitations WHERE id IN (
             SELECT id FROM invitations
               WHERE expires_at::timestamptz <= clock_timestamp() - interval '${KEPT_DAYS} days'
                 AND NOT end_result AND NOT (status = 'used' AND written_at IS NULL)
               FOR UPDATE SKIP LOCKED)`,
        ),
      ),
    );
  }
}

/** The invitation as it is once confirmed, for the answer: used, its account name emptied. */
function confirmedOf(i: Invitation, resultId: string): Invitation {
  const { accountName: _, ...rest } = i;
  return { ...rest, resultId, state: "used" };
}
interface TenantRow {
  readonly id: string;
  readonly owner: string;
  readonly state: string;
  readonly cell: string;
  readonly database: string;
}
/** The directory's rows of `tenant` and of the tenant `user` owns, by ID. */
async function tenantsOf(
  tx: ReadTx,
  tenant: TenantId,
  user: UserId | undefined,
  lock: "FOR SHARE" | "",
): Promise<readonly TenantRow[]> {
  const r = await tx.query<TenantRow>(
    `SELECT id, owner, state, cell, database FROM tenants WHERE id = $1 OR owner = $2
       ORDER BY id ${lock}`,
    [tenant, user ?? null],
  );
  return r.rows;
}
/** The tenant's own row; refused when it is being deleted. */
function ownTenant(rows: readonly TenantRow[], tenant: TenantId): TenantRow {
  const here = rows.find((x) => x.id === tenant);
  if (here === undefined || frozen(here.state)) {
    throw new ContractError("unauthenticated", "the tenant is being deleted", {
      reason: "account_disabled",
    });
  }
  return here;
}

const frozen = (state: string) => state === "deleting" || state === "purging";
const notFound = () =>
  new ContractError("not_found", "no such invitation", { reason: "invitation" });
const used = () => invalid("invitation_used", "the invitation was used");
const notAccepted = () => invalid("invitation_not_accepted", "nobody accepted it");
const withdrawn = () => invalid("invitation_withdrawn", "the invitation was withdrawn");
/** The tenant could not be opened now, as the pool and its storage say it. */
const cannotOpen = (e: unknown) =>
  (e as { name?: unknown } | null)?.name === "TenantPoolError" ||
  (e as { name?: unknown } | null)?.name === "PostgresStoreError";

/** Records that the result was written to the tenant; false when the invitation is not at that step. */
async function markWritten(tx: Tx, id: string, resultId: string): Promise<boolean> {
  const r = await tx.query(
    `UPDATE invitations SET written_at = ${CLOCK}, account_name = NULL
       WHERE id = $1 AND status = 'used' AND result_id = $2 AND written_at IS NULL RETURNING id`,
    [id, resultId],
  );
  return r.rows.length > 0;
}
