// Opening a link as someone signed in (12-artifacts/06-sharing §1 "Opening"): which of the people
// added they are, the share claimed for their account the first time; and, from then on, whether
// they still are. Whether the share is in force is checked where it is evaluated.

import type { ReadTx } from "@fluxvita/saveslot-kernel";
import type { TenantId, UserId } from "../control-plane.ts";
import { maskedEmail } from "../email-address.ts";
import { accountActive, CLOCK } from "../invitations.ts";
import type { ControlDb } from "../server-control-plane.ts";
import type { TenantPool } from "../tenant-pool.ts";
import { emailOf } from "../web-sessions.ts";
import { ownerCall } from "./share-access.ts";
import { shareNow } from "./share-owner.ts";
import { claimRow, openable } from "./share-rows.ts";

export interface SharedOpeningDeps {
  readonly db: Pick<ControlDb, "read" | "write">;
  readonly pool: Pick<TenantPool, "use">;
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
  readonly role: string;
  /** `SAVESLOT_TRUST_VERIFIED_EMAIL`: off, no session has an address, whatever its row holds. */
  readonly byEmail: boolean;
}

/** The share someone may see, as its index row has it. */
export interface OpenedShare {
  readonly share: string;
  readonly tenant: TenantId;
  readonly artifact: string;
  readonly viewer: string;
}

export type Opened =
  | ({ readonly is: "shared" } & OpenedShare)
  /** Their own Artifact. */
  | { readonly is: "own"; readonly artifact: string }
  /**
   * Nothing for them, whatever the reason. `noEmail` is of their session alone, and so says nothing
   * of the link.
   */
  | {
      readonly is: "none";
      readonly noEmail: boolean;
      /** Its address counts no more, and may open this link after signing in again; of the session alone. */
      readonly emailExpired?: true;
    };

/** How often a claim that lost to another is judged again. */
const TRIES = 3;

interface Session {
  readonly user: UserId;
  readonly name: string;
  readonly email?: string;
  readonly emailExpired?: true;
}

/** An account's name as the owner is told it: masked wherever something reads as an address. */
const shownName = (name: string): string => name.replace(/[^\s@]+@[^\s@]+/gu, maskedEmail);

export class SharedOpening {
  readonly #d: SharedOpeningDeps;
  constructor(deps: SharedOpeningDeps) {
    this.#d = deps;
  }

  /** The web session, by its token's hash, while it lasts. */
  async #session(tx: ReadTx, hash: string): Promise<Session | undefined> {
    const r = await tx.query<{
      user_id: string;
      name: string;
      email: string | null;
      login_sid: string | null;
      established_at: string;
      now: string;
    }>(
      `SELECT user_id, name, email, login_sid, established_at, ${CLOCK} AS now FROM web_sessions
        WHERE token_hash = $1 AND expires_at > ${CLOCK}`,
      [hash],
    );
    const s = r.rows[0];
    return s === undefined
      ? undefined
      : {
          user: s.user_id as UserId,
          name: s.name,
          ...(this.#d.byEmail ? emailOf(s, s.now) : {}),
        };
  }

  /**
   * What opening `by` gives the web session of this token hash. The owner's tenant is opened only
   * where a row of theirs has been found, and only to tell whether an earlier one still stands.
   */
  async open(
    by: { readonly linkHash: string | undefined } | { readonly share: string },
    session: string,
  ): Promise<Opened> {
    for (let n = 0; n < TRIES; n++) {
      const found = await this.#d.db.read(async (tx) => {
        const s = await this.#session(tx, session);
        if (s === undefined) return undefined;
        const [table, key, value] =
          "share" in by
            ? (["artifact_share_index", "share", by.share] as const)
            : (["artifact_links", "token_hash", by.linkHash ?? null] as const);
        const r = await tx.query<{ tenant: TenantId; artifact: string; owner: UserId }>(
          `SELECT l.tenant, l.artifact, t.owner FROM ${table} l
             JOIN tenants t ON t.id = l.tenant AND t.state = 'active' WHERE l.${key} = $1`,
          [value],
        );
        const at = r.rows[0];
        if (at === undefined || !(await accountActive(tx, at.owner, ""))) return { s };
        const { tenant, artifact, owner } = at;
        if (owner === s.user) return { s, own: artifact };
        return {
          s,
          at: { tenant, artifact },
          rows: await openable(tx, { tenant, artifact, ...s }),
        };
      });
      const none: Opened =
        found?.s.emailExpired === true
          ? { is: "none", noEmail: false, emailExpired: true }
          : { is: "none", noEmail: found?.s.email === undefined };
      if (found === undefined) return none;
      if (found.own !== undefined) return { is: "own", artifact: found.own };
      const { s, at, rows } = found;
      if (at === undefined) return none;
      const { claimed, offered } = rows;
      const mine = (r: NonNullable<typeof claimed>): Opened => ({
        is: "shared",
        share: r.share,
        ...at,
        viewer: r.viewer,
      });
      if (offered === undefined) return claimed === undefined ? none : mine(claimed);
      if (
        claimed !== undefined &&
        (await this.#d.pool
          .use(at.tenant, (t) => shareNow(ownerCall(this.#d.role, t), claimed.share))
          .then((x) => x?.state === "active"))
      )
        return mine(claimed);
      const done = await this.#d.db.write(async (tx) =>
        // Locked: an account being deleted leaves no row behind.
        (await accountActive(tx, s.user))
          ? await claimRow(tx, {
              ...at,
              share: offered.share,
              user: s.user,
              accountName: shownName(s.name),
              ...(claimed !== undefined ? { ended: claimed.share } : {}),
            })
          : false,
      );
      if (done) return mine(offered);
    }
    return { is: "none", noEmail: false };
  }

  /**
   * Whether a share opened before may still be read by this account in this web session: the session
   * is theirs and not ended, the account enabled, and the share still claimed by it. One from before
   * addresses were added is as good.
   */
  stillOpen(o: {
    readonly share: string;
    readonly user: UserId;
    readonly session: string;
  }): Promise<OpenedShare | undefined> {
    return this.#d.db.read(async (tx) => {
      const s = await this.#session(tx, o.session);
      if (s?.user !== o.user || !(await accountActive(tx, o.user, ""))) return undefined;
      const r = await tx.query<OpenedShare & { owner: UserId }>(
        `SELECT x.share, x.tenant, x.artifact, x.viewer, t.owner FROM artifact_share_index x
           JOIN tenants t ON t.id = x.tenant AND t.state = 'active'
          WHERE x.share = $1 AND x.user_id = $2`,
        [o.share, o.user],
      );
      const row = r.rows[0];
      if (row === undefined || !(await accountActive(tx, row.owner, ""))) return undefined;
      const { owner: _, ...opened } = row;
      return opened;
    });
  }
}
