// What is shared with an account, as that account sees it (12-artifacts/06-sharing «4. What the
// other account sees», «6. Where it is stored»): found by the control database's index, of the
// account asking only, and given by the owner's tenant. The tenant is borrowed here.

import { sqlStateOf } from "@fluxvita/saveslot-kernel";
import { TenantAdmission } from "../admission.ts";
import { ContractError } from "../contract-error.ts";
import type { TenantId, UserId } from "../control-plane.ts";
import type { CursorKeys } from "../cursor.ts";
import { accountActive } from "../invitations.ts";
import { TenantRateLimiter } from "../rate-limit.ts";
import type { ControlDb } from "../server-control-plane.ts";
import { errorKind } from "../tenant-deletion.ts";
import { tenantNames } from "../tenant-names.ts";
import { type OpenTenant, type TenantPool, TenantPoolError } from "../tenant-pool.ts";
import { invalid } from "./reads.ts";
import { ownerCall } from "./share-access.ts";
import {
  BUSY_RETRY_AFTER,
  noShare,
  type SharedCall,
  sharedEvaluate,
  sharedTitle,
} from "./share-evaluate.ts";

/** A page of the list, by default and at most. */
export const SHARED_PAGE = 20;

export interface SharedDeps {
  readonly db: Pick<ControlDb, "read">;
  readonly pool: Pick<TenantPool, "use">;
  readonly cursors: CursorKeys;
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
  readonly role: string;
  /** The service log: why the control database could not be read, which the answer does not say. */
  readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  /** Milliseconds, never going back: the limits of each share are counted by it. */
  readonly monotonic: () => number;
}

/** One answer, whether it is the control database or the owner's tenant that cannot be read now. */
const unread = () =>
  new ContractError("unavailable", "it cannot be read now; try again", {
    reason: "busy",
    retry_after: BUSY_RETRY_AFTER,
  });

/** Evaluations of one share a minute, one at a time (06-sharing «4. What the other account sees»). */
export const SHARE_EVALUATIONS_PER_MINUTE = 30;

/** Every limit gives this one answer: which it was would tell that the owner is busy. */
const limited = () =>
  new ContractError("rate_limited", "too many requests; try again", {
    reason: "busy",
    retry_after: BUSY_RETRY_AFTER,
  });

/** 04-contract-types §10.5 `SharedEntry`. */
export interface ListedShared {
  readonly share: string;
  readonly title?: string;
  readonly from?: string;
  readonly confirmed_at?: string;
  readonly available?: false;
  readonly unavailable?: true;
}

interface Row {
  readonly share: string;
  readonly tenant: TenantId;
  readonly viewer: string;
  readonly owner: UserId;
  readonly created_at: string;
}

const COLUMNS = "x.share, x.tenant, x.viewer, x.created_at, t.owner";
/** Of a tenant that is being deleted nothing is given: the answer is that of a withdrawal. */
const FROM = "artifact_share_index x JOIN tenants t ON t.id = x.tenant AND t.state = 'active'";

export class SharedWithMe {
  readonly #d: SharedDeps;
  /** By share, not by tenant. */
  readonly #oneAtATime: TenantAdmission;
  readonly #perMinute: TenantRateLimiter;
  constructor(deps: SharedDeps) {
    this.#d = deps;
    this.#oneAtATime = new TenantAdmission(1, { now: deps.monotonic });
    this.#perMinute = new TenantRateLimiter(
      SHARE_EVALUATIONS_PER_MINUTE,
      SHARE_EVALUATIONS_PER_MINUTE,
      deps.monotonic,
    );
  }

  /** Reads the control database; one that cannot be read is told as an owner's tenant is. */
  async #control<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (e) {
      if (e instanceof ContractError) throw e;
      const state = sqlStateOf(e);
      this.#d.warn("shared_index_unread", {
        error: errorKind(e),
        ...(state !== undefined ? { sql_state: state } : {}),
      });
      throw unread();
    }
  }

  /** As the owner, in their tenant; its anchor is in the control database, so read as that is. */
  #as(t: OpenTenant) {
    const { tenant, ctx } = ownerCall(this.#d.role, t);
    const read: OpenTenant["anchor"]["read"] = (of) => this.#control(() => t.anchor.read(of));
    return { ctx, tenant: { ...tenant, anchor: { read } } };
  }

  /**
   * `shared.list`, the latest first; `position`: what the cursor given held (`kernelCall`). A share
   * no longer in force is left out, so a page may be short.
   */
  async list(
    user: UserId,
    o: { readonly limit?: unknown; readonly position?: unknown; readonly now: string },
  ): Promise<{ readonly shared: ListedShared[]; readonly cursor?: string }> {
    const limit = o.limit ?? SHARED_PAGE;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > SHARED_PAGE)
      throw invalid("limit");
    let after: string[] = [];
    if (o.position !== undefined) {
      after = String(o.position).split(" ");
      if (after.length !== 3 || after[0] !== "shared") throw invalid("cursor");
    }
    const rows = await this.#control(() =>
      this.#d.db.read(async (tx) => {
        const r = await tx.query<Row>(
          `SELECT ${COLUMNS} FROM ${FROM}
            WHERE x.user_id = $1 AND ($2::text IS NULL OR (x.created_at, x.share) < ($2, $3))
            ORDER BY x.created_at DESC, x.share DESC LIMIT $4`,
          [user, after[1] ?? null, after[2] ?? null, limit + 1],
        );
        return r.rows;
      }),
    );
    const page = rows.slice(0, limit);
    const shared: ListedShared[] = [];
    // One at a time: each may open a tenant.
    for (const row of page) {
      const entry = await this.#entry(row);
      if (entry !== undefined) shared.push(entry);
    }
    const last = page.at(-1);
    return {
      shared,
      ...(rows.length > limit && last !== undefined
        ? {
            cursor: this.#d.cursors.sign(`shared ${last.created_at} ${last.share}`, user, o.now),
          }
        : {}),
    };
  }

  async #entry(row: Row): Promise<ListedShared | undefined> {
    const owner = await this.#control(async () =>
      (await this.#d.db.read((tx) => accountActive(tx, row.owner, "")))
        ? await tenantNames(this.#d.db, row.tenant, row.owner)
        : undefined,
    );
    if (owner === undefined) return undefined;
    const { userName } = owner;
    const known = { share: row.share, ...(userName !== undefined ? { from: userName } : {}) };
    try {
      const { title, confirmedAt } = await this.#d.pool.use(row.tenant, (t) =>
        sharedTitle({ ...this.#as(t), share: row.share, viewer: row.viewer }),
      );
      return title === undefined
        ? { ...known, confirmed_at: confirmedAt, available: false }
        : { ...known, title, confirmed_at: confirmedAt };
    } catch (e) {
      if (e instanceof ContractError && e.code === "not_found") return undefined;
      if (tenantUnread(e)) return { ...known, unavailable: true };
      throw e;
    }
  }

  /** `shared.evaluate`: by the share's ID, for the account it is shared with. */
  async evaluate(
    user: UserId,
    o: Pick<SharedCall, "params" | "ifNoneMatch" | "clock" | "warn"> & { readonly share: string },
  ): ReturnType<typeof sharedEvaluate> {
    const row = await this.#control(() =>
      this.#d.db.read(async (tx) => {
        const r = await tx.query<Row>(
          `SELECT ${COLUMNS} FROM ${FROM} WHERE x.share = $1 AND x.user_id = $2`,
          [o.share, user],
        );
        const found = r.rows[0];
        return found !== undefined && (await accountActive(tx, found.owner, ""))
          ? found
          : undefined;
      }),
    );
    if (row === undefined) throw noShare();
    const { userName } = await this.#control(() => tenantNames(this.#d.db, row.tenant, row.owner));
    // Counted only for a share that is theirs: no one else can use up its places.
    const leave = this.#oneAtATime.enter(row.share);
    if (leave === undefined) throw limited();
    try {
      try {
        this.#perMinute.take(row.share);
      } catch {
        throw limited();
      }
      return await this.#d.pool.use(row.tenant, (t) =>
        sharedEvaluate({
          ...o,
          ...this.#as(t),
          cursors: this.#d.cursors,
          viewer: row.viewer,
          ...(userName !== undefined ? { from: userName } : {}),
        }),
      );
    } catch (e) {
      // What holds the tenant is not told.
      if (e instanceof TenantPoolError && e.code === "requests_max") throw limited();
      if (tenantUnread(e)) throw unread();
      throw e;
    } finally {
      leave();
    }
  }
}

/** The owner's tenant, or what is kept in it of the Artifacts, cannot be opened for the moment. */
export const tenantUnread = (e: unknown): boolean =>
  e instanceof TenantPoolError ||
  (e as { name?: unknown } | null)?.name === "PostgresStoreError" ||
  (e instanceof ContractError && e.code === "unavailable");
