// The kind `operation` of the confirmation page for the user in person (docs/spec/13-web-viewer/
// 08-reverification.md «The confirmation page»): what a front end in a browser asked for, shown to
// the user it is of, refused by them, or carried out under a sign-in newer than it, one sign-in for one
// operation. confirm-page.ts has checked the link, the user and the tenant, and a `POST`'s origin.
//
// A sign-in not new enough is shown the operation and may refuse it; signing in again is a link and
// not a form, since a browser holds the redirects after a form's answer against `form-action`, and
// the platform's login may be elsewhere. It only starts a sign-in. Its way back carries a mark no
// one else can make, so that a sign-in that came back no newer is told from a first visit.

import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  CONFIRM_CLICK_DELAY_MS,
  CONFIRM_PATH,
  CONFIRM_RETURN_PATH,
  type ConfirmationEntry,
  type Confirmations,
  ContractError,
  type ControlPendingOperations,
  type CurrentUser,
  claimOnPage,
  confirmationLive,
  errorKind,
  escapeHtml,
  type IdentityRequest,
  isAskedSharing,
  kernelCall,
  PageClaimRefused,
  type PendingOperation,
  type Principal,
  type RecordedParams,
  recordedExport,
  recordedSharing,
  runOperation,
  type Scope,
  tokenHash,
  UserSessionError,
} from "@fluxvita/saveslot-service";
import { carryOut, rejectOne } from "../confirmations.ts";
import { streamExport } from "../export-stream.ts";
import type { ConfirmPageContext } from "./confirm-context.ts";
import { DECLINE, formBinding, page, say, send } from "./confirm-html.ts";
import type { ConfirmTexts } from "./confirm-texts.ts";
import { FORM_SECONDS, identityResponse, redirect } from "./consent.ts";
import { signedInSince, signInOf } from "./fresh-login.ts";
import { operationTexts } from "./operation-texts.ts";
import { type OtherAccount, operationParams, operationResult } from "./operation-view.ts";
import { type Lang, oauthTexts } from "./texts.ts";

/** The button that carries it out. */
const DO = "do";
/** The query of the link that signs in again, and of its way back. */
const SIGN_IN = "sign_in";
const AGAIN = "again";

/**
 * How long a download waits for the browser to take what was written. Longer than for a program
 * (EXPORT_STALL_MS): a browser may stop taking it while it asks whether, or where, to save the file.
 */
export const DOWNLOAD_STALL_MS = 5 * 60_000;
/** A download's answer: a file and no page, which leaves the page it was asked for on in place. */
const fileHeaders = (now: string) => ({
  "content-disposition": `attachment; filename="saveslot-export-${now.slice(0, 10)}.ndjson"`,
  "x-content-type-options": "nosniff",
});

const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));
const utc = (at: string) => `${at.slice(0, 10)} ${at.slice(11, 16)} UTC`;

/**
 * Whether what is said of an operation is that its download began, not that the file is there. From
 * its claim on: a button pressed twice asks again before the first answer has begun.
 */
const beganDownload = (p: Pick<PendingOperation, "kind" | "status"> | undefined) =>
  p?.kind === "export" && (p.status === "executing" || p.status === "executed");

/** For a link already used: that a download began from it. Undefined: nothing of its own to say. */
export async function usedForDownload(
  pending: ControlPendingOperations,
  entry: ConfirmationEntry,
  user: CurrentUser["user"],
  lang: Lang,
): Promise<string | undefined> {
  if (entry.kind !== "operation" || entry.usedAt === undefined) return undefined;
  const p = await pending.get(user, entry.object);
  return beganDownload(p) ? operationTexts(lang).downloadBegan : undefined;
}

export interface OperationPage {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly ctx: ConfirmPageContext;
  readonly confirmations: Confirmations;
  readonly pending: ControlPendingOperations;
  readonly entry: ConfirmationEntry;
  readonly who: CurrentUser;
  readonly ident: IdentityRequest;
  /** The `POST`'s form; none on a `GET`. */
  readonly form: URLSearchParams | undefined;
  /** Whether this is the way back after a login, not the page. */
  readonly isReturn: boolean;
  readonly t: ConfirmTexts;
  readonly lang: Lang;
  readonly now: string;
}

export async function operationPage(o: OperationPage): Promise<number> {
  const { res, ctx, confirmations, pending, who, t, now } = o;
  const w = operationTexts(o.lang);
  const p = await pending.get(who.user, o.entry.object);
  if (p === undefined || p.tenant !== o.entry.tenant || p.paramsHash !== o.entry.version) {
    return say(t, res, 404, w.gone);
  }
  const words = w.of[p.kind];
  const heading = words.title;
  // Where the user came from, by the deployment's settings, never by the request.
  const from = ctx.returnTo?.[p.asker.from];
  const backTo =
    from === undefined
      ? ""
      : `<p><a href="${escapeHtml(from)}">${escapeHtml(w.back[p.asker.from])}</a></p>`;
  const tell = (status: number, message: string) =>
    send(res, status, page(t, `<p role="alert">${escapeHtml(message)}</p>${backTo}`, heading));
  const closed = (x: PendingOperation | undefined) =>
    tell(410, beganDownload(x) ? w.downloadBegan : w.closed);
  if (p.status !== "waiting") return closed(p);

  const newer = signedInSince(who, p.createdAt);
  const signIn = signInOf(who);
  const usable = async () => newer && !(await pending.loginUsed(signIn));

  if (o.isReturn) {
    const back = confirmations.returnOf(o.entry);
    const token = confirmations.tokenOf(o.entry);
    const mark = confirmations.againOf(o.entry);
    if (back === undefined || token === undefined || mark === undefined) {
      return tell(410, t.expired);
    }
    if (o.ident.query.get(SIGN_IN) !== undefined) {
      return identityResponse(
        res,
        await ctx.identity.beginLogin(o.ident, `${CONFIRM_RETURN_PATH}${back}?${AGAIN}=${mark}`, {
          promptLogin: true,
        }),
        oauthTexts(o.lang),
      );
    }
    // Not newer, or the same signing in that carried out another: asking once more would not help.
    if (o.ident.query.get(AGAIN) === mark && !(await usable())) {
      await pending.reloginFailed(who.user, p.id);
    }
    return redirect(res, `${CONFIRM_PATH}${token}`);
  }

  /** The page for `e`, with a new form; recorded as shown now. */
  const show = async (e: ConfirmationEntry, status: number, notice?: string): Promise<number> => {
    const token = confirmations.tokenOf(e);
    const back = confirmations.returnOf(e);
    const good = await usable();
    if (token === undefined || back === undefined || !(await confirmations.show(e, now))) {
      return tell(410, t.expired);
    }
    const onPage = good || p.reloginFailed !== true;
    // Who it is for, as it is now. Not to be read, it is not offered: nobody confirms a share
    // without being told whose account it is.
    const other: OtherAccount | undefined =
      p.kind === "artifact.share_confirm"
        ? await ctx.sharing
            ?.otherAccount(
              p.tenant,
              p.params as unknown as RecordedParams["artifact.share_confirm"],
            )
            .catch((e: unknown) => {
              ctx.warn("confirmation_account_unread", { confirmation: p.id, error: errorKind(e) });
              return { unread: true };
            })
        : undefined;
    const doable = good && (p.kind !== "artifact.share_confirm" || other?.account !== undefined);
    const offered = doable ? `${DO} ${DECLINE}` : DECLINE;
    const formToken = randomBytes(32).toString("base64url");
    await ctx.deps.store.putForm(
      tokenHash(formToken),
      formBinding(who.session, e, offered),
      new Date(Date.parse(now) + FORM_SECONDS * 1000).toISOString(),
    );
    const para = (s: string) => `<p>${escapeHtml(s)}</p>`;
    const button = (value: string, label: string, main = false) =>
      `<button type="submit" name="choice" value="${value}"${main ? ' class="primary"' : ""}>${escapeHtml(label)}</button>`;
    const started = w.started[p.asker.from]({
      ago: minutes(Date.parse(now) - Date.parse(p.createdAt)),
      left: minutes(Date.parse(p.expiresAt) - Date.parse(now)),
      at: utc(p.expiresAt),
    });
    const scopes = oauthTexts(o.lang).scope;
    const body = [
      ...(notice === undefined ? [] : [`<p role="alert">${escapeHtml(notice)}</p>`]),
      para(started),
      para(t.signedInAs(who.name)),
      operationParams(w, p, (s) => scopes[s as Scope] ?? s, other),
      para(words.consequence),
      ...(p.kind === "export" && onPage ? [para(w.downloadOr(p.id))] : []),
      ...(!onPage
        ? [para(w.commandLine(p.id))]
        : good
          ? []
          : [
              para(w.again),
              `<p><a href="${CONFIRM_RETURN_PATH}${escapeHtml(back)}?${SIGN_IN}=1">${escapeHtml(w.signInAgain)}</a></p>`,
            ]),
      `<form method="post" action="${CONFIRM_PATH}${escapeHtml(token)}" autocomplete="off">`,
      `<input type="hidden" name="form_token" value="${escapeHtml(formToken)}">`,
      `<input type="hidden" name="offered" value="${offered}">`,
      `<div class="actions">`,
      ...(doable ? [button(DO, words.action, true)] : []),
      button(DECLINE, w.refuse),
      "</div></form>",
    ];
    return send(res, status, page(t, body.join("\n"), heading));
  };

  const form = o.form;
  if (form === undefined) return show(o.entry, 200);

  // The click delay first: refused, nothing used, the page shown again.
  const shownBy = new Date(Date.parse(now) - CONFIRM_CLICK_DELAY_MS).toISOString();
  if (o.entry.shownAt === undefined || o.entry.shownAt > shownBy) {
    return show(o.entry, 400, t.tooSoon);
  }
  const one = (name: string) => {
    const all = form.getAll(name);
    return all.length === 1 ? (all[0] as string) : undefined;
  };
  const [formToken, offered, choice] = [one("form_token"), one("offered"), one("choice")];
  if (formToken === undefined || offered === undefined || choice === undefined) {
    return tell(403, t.form);
  }
  if (!offered.split(" ").includes(choice)) return tell(400, t.form);
  const formHash = tokenHash(formToken);
  const boundTo = formBinding(who.session, o.entry, offered);
  /** The link was not used: shown again meanwhile, which starts the click delay again, or over. */
  const linkNotUsed = async () => {
    const now2 = await confirmations.byToken(confirmations.tokenOf(o.entry) ?? "");
    return now2 !== undefined && confirmationLive(now2, now)
      ? show(now2, 400, t.shownAgain)
      : tell(410, t.expired);
  };

  if (choice === DECLINE) {
    if (!(await ctx.deps.store.useForm(formHash, boundTo, now))) {
      return show(o.entry, 400, t.formAgain);
    }
    if ((await confirmations.use(o.entry, now)) === undefined) return linkNotUsed();
    try {
      await rejectOne({ pending, warn: ctx.warn, user: who.user, by: "page" }, p.id);
    } catch (e) {
      if (e instanceof ContractError) return tell(410, w.closed);
      throw e;
    }
    return tell(200, w.refused);
  }

  if (choice !== DO) return tell(400, t.form);
  if (!(await usable())) {
    // The signing in may have been used by this very form, sent a moment before.
    const at = await pending.get(who.user, p.id);
    return at?.status === "waiting" ? show(o.entry, 403, w.again) : closed(at);
  }
  let claimed: PendingOperation;
  try {
    claimed = await ctx.identity.inLogin(who.user, who.session, now, (tx) =>
      claimOnPage(tx, {
        user: who.user,
        id: p.id,
        login: signIn,
        form: { hash: formHash, boundTo },
        link: o.entry.hash,
        now,
        shownBy,
      }),
    );
  } catch (e) {
    // Signed out, or the account stopped, since the request came in.
    if (e instanceof UserSessionError) return tell(403, t.form);
    if (!(e instanceof PageClaimRefused)) throw e;
    if (e.why === "login_used") return show(o.entry, 403, w.again);
    if (e.why === "form") return show(o.entry, 400, t.formAgain);
    if (e.why === "link") return linkNotUsed();
    return closed(await pending.get(who.user, p.id));
  }

  const { userCaller, cursors, windows } = ctx;
  if (userCaller === undefined || cursors === undefined || windows === undefined) {
    throw new Error("the confirmation page has no way to act as the user");
  }
  const caller = userCaller(p.tenant, who.user);
  let begun = false;
  try {
    const result = await carryOut<unknown, Principal>(
      { pending, warn: ctx.warn, by: "page", use: (fn) => caller.use(fn) },
      claimed,
      async (_, tenant, principal, done) => {
        begun = true;
        if (p.kind === "export") {
          const call = kernelCall({
            principal,
            tenant,
            operation: "export",
            body: recordedExport(p.params as unknown as RecordedParams["export"]),
            now,
            windows,
            cursors,
          });
          return streamExport(o.req, res, {
            tenant,
            call,
            warn: ctx.warn,
            stallMs: DOWNLOAD_STALL_MS,
            headers: fileHeaders(now),
            done,
          });
        }
        if (isAskedSharing(p.kind)) {
          if (ctx.sharing === undefined) throw new Error("sharing is not served here");
          return ctx.sharing.run({
            operation: p.kind,
            user: who.user,
            tenant: tenant.tenant,
            call: kernelCall({
              principal,
              tenant,
              operation: p.kind,
              body: recordedSharing(p.kind, p.params),
              now,
              windows,
              cursors,
            }),
            warn: ctx.warn,
          });
        }
        return runOperation({
          tenant,
          cursors,
          operation: p.kind,
          call: kernelCall({
            principal,
            tenant,
            operation: p.kind,
            body: {},
            now,
            windows,
            cursors,
          }),
          warn: ctx.warn,
          recorded: p.params,
        });
      },
    );
    // The file was the answer, whole or cut off.
    if (p.kind === "export") return 200;
    return send(res, 200, page(t, `${operationResult(w, p, result)}${backTo}`, heading));
  } catch (e) {
    if (!begun) {
      // The tenant was not to be had: it waits again, and its link was used. A new one.
      ctx.warn("confirmation_released", { confirmation: p.id });
      // Voided instead, when the login it was asked for under ended meanwhile.
      if ((await pending.get(who.user, p.id))?.status !== "waiting") return tell(410, w.closed);
      const again = await confirmations.issueEntry(
        {
          tenant: o.entry.tenant,
          account: o.entry.account,
          kind: "operation",
          object: p.id,
          version: p.paramsHash,
          issuer: o.entry.issuer,
        },
        now,
      );
      return show(again, 503, w.notNow);
    }
    if (e instanceof ContractError && e.code !== "internal") {
      return tell(409, e.code === "confirmation_mismatch" ? w.changed : t.failed(e.code));
    }
    ctx.warn("confirmation_unsure", {
      confirmation: p.id,
      error: e instanceof Error ? e.name : "unknown",
    });
    // An export throws only before its first line; after it, the connection is cut instead.
    return tell(500, p.kind === "export" ? w.noFile : w.unsure);
  }
}
