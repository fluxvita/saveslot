// Opening what someone else shares, and evaluating it on the sandboxed page (12-artifacts/
// 07-public-links «8. The sandboxed page, the relay page and the endpoints»): the relay page opens
// it with the visitor's web session and is given a view credential; the sandboxed page, which has
// no session, evaluates with that. Each use asks again whether the web session, the account and
// the share are what the credential says.

import type { SharedOpenResult } from "@fluxvita/saveslot-contract";
import { linkTokenHash } from "../artifact-links.ts";
import { ContractError } from "../contract-error.ts";
import type { UserId } from "../control-plane.ts";
import type { DerivedKeys } from "../derived-keys.ts";
import { readView, signView } from "../view-credential.ts";
import { invalid } from "./reads.ts";
import type { sharedEvaluate } from "./share-evaluate.ts";
import type { SharedOpening } from "./share-open.ts";
import { noShare } from "./share-owner.ts";
import { readControl, type SharedDeps, type SharedWithMe } from "./shared.ts";

export interface SharedViewsDeps {
  readonly opening: Pick<SharedOpening, "open" | "stillOpen">;
  readonly shared: Pick<SharedWithMe, "evaluate">;
  /** Of `VIEW_CREDENTIAL_PURPOSE`. */
  readonly keys: DerivedKeys;
  readonly now: () => string;
  readonly warn: SharedDeps["warn"];
  /** Where to verify an address (06-cli §4.1 `SAVESLOT_VERIFY_EMAIL_URL`). */
  readonly verifyEmailUrl?: string;
}

export class SharedViews {
  readonly #d: SharedViewsDeps;
  constructor(deps: SharedViewsDeps) {
    this.#d = deps;
  }

  /** `shared.open`: `{token}` or `{share}`, for the web session of this token hash. */
  async open(
    who: { readonly user: UserId; readonly session: string },
    params: Readonly<Record<string, unknown>>,
  ): Promise<SharedOpenResult> {
    const given = Object.keys(params);
    const [name] = given;
    if (given.length !== 1 || (name !== "token" && name !== "share"))
      throw invalid(given.find((k) => k !== "token" && k !== "share") ?? "token");
    const value = params[name];
    if (typeof value !== "string") throw invalid(name);
    const by = name === "token" ? { linkHash: linkTokenHash(value) } : { share: value };
    const r = await readControl(this.#d.warn, () => this.#d.opening.open(by, who.session));
    if (r.is === "own") return { own: r.artifact };
    if (r.is === "shared") return signView(this.#d.keys, { ...who, share: r.share }, this.#d.now());
    // Of the session alone: said for a link that is real and for one that is not.
    if (r.emailExpired)
      throw new ContractError("not_found", "no such share", {
        reason: "share",
        verified_email_expired: true,
      });
    throw r.noEmail
      ? new ContractError("not_found", "no such share", {
          reason: "share",
          no_verified_email: true,
          ...(this.#d.verifyEmailUrl !== undefined
            ? { verify_email_url: this.#d.verifyEmailUrl }
            : {}),
        })
      : noShare();
  }

  /** `shared.evaluate` with a view credential. */
  async evaluate(o: {
    readonly view: unknown;
    readonly params?: unknown;
    readonly ifNoneMatch?: unknown;
  }): ReturnType<typeof sharedEvaluate> {
    const of = readView(this.#d.keys, o.view, this.#d.now());
    // Told apart from the rest: the page gets a new one by itself, and only then.
    if (of === undefined)
      throw new ContractError("unauthenticated", "the view credential is not good any more", {
        reason: "view_expired",
      });
    const user = of.user as UserId;
    const stands = await readControl(this.#d.warn, () =>
      this.#d.opening.stillOpen({ ...of, user }),
    );
    if (stands === undefined) throw noShare();
    return this.#d.shared.evaluate(user, {
      share: of.share,
      params: o.params,
      ifNoneMatch: o.ifNoneMatch,
    });
  }
}
