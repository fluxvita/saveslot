// The page for accepting an invitation (docs/zh-CN/spec/05-surfaces.md §15 "The page for accepting
// an invitation"), one for every kind. The link is `/invite#<token>`: a fragment reaches no server
// and does not survive a login, so `GET /invite` gives a page with one fixed script that keeps the
// token in the tab and hands it over with `POST /invite`; `GET /oauth/invite`, where a login comes
// back to, only moves on to it. What the page shows and what an answer does is `Invitations`.
//
// An answer's form token is bound to the login, the invitation's token and the account name shown:
// when any of them is another by then, nothing is accepted and the page is shown again.

import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  escapeHtml,
  type IdentityRequest,
  type Invitation,
  type InvitationKind,
  type InvitationLook,
  type Invitations,
  tokenHash,
} from "@fluxvita/saveslot-service";
import { requestUrl } from "../request-host.ts";
import {
  type ConsentContext,
  cookiesOf,
  errorPage,
  FORM_SECONDS,
  fieldsOf,
  headersOf,
  identityResponse,
  moveOn,
  page,
  readForm,
  redirect,
  sendPage,
  switchAccount,
} from "./consent.ts";
import { type InviteTexts, inviteTexts } from "./invite-texts.ts";
import { type Lang, langOf, oauthTexts } from "./texts.ts";

export const INVITE_PATH = "/invite";
/** Where a login comes back to (02-architecture §12: return addresses are under `/oauth/`). */
export const INVITE_RETURN_PATH = "/oauth/invite";

/** What the page says of one kind of access. */
export interface InvitationPage {
  /**
   * What an invitation gives: `label` and `notes` are the kind's own texts, `value` anyone's.
   * `gone`: what it would give is not there any more. `unavailable`: it cannot be read for now.
   */
  readonly gives: (
    i: Invitation,
    lang: Lang,
  ) => Promise<
    | {
        readonly lines: readonly { readonly label: string; readonly value: string }[];
        readonly notes?: readonly string[];
      }
    | "gone"
    | "unavailable"
  >;
  /** To a person who has this access already; the page's own text otherwise. */
  readonly hasAlready?: (lang: Lang) => string;
}

export interface InvitePageDeps {
  readonly service: Pick<Invitations, "look" | "accept">;
  readonly kinds: Partial<Readonly<Record<InvitationKind, InvitationPage>>>;
}

/**
 * The page's one script. A token in the address goes to the tab's storage and out of the address;
 * then the page with the empty form (`data-open`) hands it over, any other is left for that page. A
 * page the token is of no more use to (`data-done`) drops it. A link opened in a tab that is on this
 * page already changes the fragment only, and loads nothing by itself.
 */
export const INVITE_SCRIPT =
  '{const k="saveslot_invite",d=document,s=sessionStorage,take=()=>{const h=location.hash.slice(1);if(h){s.setItem(k,h);history.replaceState(null,"",location.pathname)}return h};' +
  'if(d.querySelector("[data-done]"))s.removeItem(k);const f=d.querySelector("form[data-open]");' +
  'if(f){take();const t=s.getItem(k);if(t){f.elements.token.value=t;f.submit()}else{d.querySelector("[data-wait]").hidden=true;d.querySelector("[data-none]").hidden=false}}' +
  'addEventListener("hashchange",()=>{if(take())location.replace(location.pathname)})}';

/** A token as `Invitations.send` makes it, or longer: nothing else is looked up. */
const TOKEN = /^[A-Za-z0-9_-]{22,128}$/;

const formBinding = (session: string, token: string, name: string) =>
  `${session} ${INVITE_PATH} ${tokenHash(token)} ${tokenHash(name)}`;

const title = (w: InviteTexts) => `<h1>${escapeHtml(w.title)}</h1>`;
const note = (text: string, bad = false) =>
  `<p class="note${bad ? " bad" : ""}"${bad ? ' role="alert"' : ""}>${escapeHtml(text)}</p>`;
/** A name or text someone wrote: under what says whose it is, kept from turning the line around. */
const said = (label: string, value: string) =>
  `<p class="sub">${escapeHtml(label)}<br><strong><bdi>${escapeHtml(value)}</bdi></strong></p>`;

/** Answers `/invite` and `/oauth/invite`; gives the status sent. */
export async function handleInvite(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ConsentContext & { readonly invitations: InvitePageDeps },
): Promise<number> {
  const lang = langOf(req.headers["accept-language"]);
  const t = oauthTexts(lang);
  const w = inviteTexts(lang);
  const url = requestUrl(req);
  const back = url.pathname === INVITE_RETURN_PATH;
  if (req.method !== "GET" && (back || req.method !== "POST")) {
    res.writeHead(405, { allow: back ? "GET" : "GET, POST", "cache-control": "no-store" });
    res.end();
    return 405;
  }
  if (back) return redirect(res, INVITE_PATH);

  const send = (
    status: number,
    body: string,
    o: { readonly userName?: string; readonly retryAfter?: number } = {},
  ) =>
    sendPage(
      res,
      status,
      page(
        t,
        `${body}\n<script>${INVITE_SCRIPT}</script>`,
        w.title,
        "",
        "",
        o.userName === undefined ? undefined : { userName: o.userName },
      ),
      [],
      o.retryAfter === undefined ? [] : [["retry-after", String(o.retryAfter)]],
      { script: INVITE_SCRIPT },
    );

  // The same for everyone: who is logged in is not looked at, and nothing is said of the link.
  if (req.method === "GET") {
    return send(
      200,
      `${title(w)}<p class="sub" data-wait>${escapeHtml(w.opening)}</p><p class="sub" data-none hidden>${escapeHtml(w.noToken)}</p>` +
        `<noscript>${note(w.noScript)}</noscript>` +
        `<form method="post" action="${INVITE_PATH}" data-open><input type="hidden" name="token"></form>`,
    );
  }

  const form = await readForm(req);
  const given = form?.getAll("token") ?? [];
  if (form === undefined || given.length !== 1) return errorPage(res, t, 400, t.errors.form);
  const token = given[0] as string;
  const ident: IdentityRequest = {
    method: req.method,
    path: url.pathname,
    query: fieldsOf(url.searchParams),
    headers: headersOf(req),
    cookies: cookiesOf(req.headers.cookie),
    remote: ctx.remote(req),
    form: fieldsOf(form),
  };
  /** To the login by a page, not a redirect: this answers a form (05 §15). */
  const login = async (again: boolean) => {
    const ended = again ? await ctx.identity.endLogin(ident) : [];
    const to = await ctx.identity.beginLogin(
      ident,
      INVITE_RETURN_PATH,
      again ? { promptLogin: true } : {},
    );
    if (to.kind !== "redirect") return identityResponse(res, to, t);
    return moveOn(res, t, to.location, [...ended, ...(to.cookies ?? [])]);
  };
  const who = await ctx.identity.currentUser(ident);
  if (who === undefined) return login(false);
  if ((await ctx.identity.userState(who.user)) !== "active") {
    return errorPage(res, t, 403, t.errors.user);
  }

  /** A form of this page: a new one-time token, the invitation's, and the account menu's action. */
  const formOf = async (inner: string) => {
    const made = randomBytes(32).toString("base64url");
    await ctx.deps.store.putForm(
      tokenHash(made),
      formBinding(who.session, token, who.name),
      new Date(Date.parse(ctx.now()) + FORM_SECONDS * 1000).toISOString(),
    );
    return (
      `<form method="post" action="${INVITE_PATH}" autocomplete="off"><input type="hidden" name="form_token" value="${made}">` +
      `<input type="hidden" name="token" value="${escapeHtml(token)}">${inner}${switchAccount(t)}</form>`
    );
  };
  const account = { userName: who.name };

  const show = async (look: InvitationLook, problem?: string): Promise<number> => {
    switch (look.is) {
      case "gone":
        return send(404, `${title(w)}<p class="sub" data-done>${escapeHtml(w.gone)}</p>`);
      case "unavailable":
        return send(503, `${title(w)}<p class="sub">${escapeHtml(w.unavailable)}</p>`, {
          retryAfter: 5,
        });
      case "own":
      case "has_already": {
        const text =
          look.is === "own"
            ? w.own
            : (ctx.invitations.kinds[look.kind]?.hasAlready?.(lang) ?? w.hasAlready);
        return send(
          409,
          `${title(w)}<p class="sub">${escapeHtml(text)}</p>${await formOf("")}`,
          account,
        );
      }
      case "accepted":
        return send(
          200,
          `<h1 data-done>${escapeHtml(w.accepted)}</h1>${said(w.code, look.code)}${note(w.codeNote)}` +
            `<p class="sub">${escapeHtml(w.acceptedNote)}</p>${await formOf("")}`,
          account,
        );
      case "open": {
        const i = look.invitation;
        const kind = ctx.invitations.kinds[i.kind];
        if (kind === undefined) throw new Error(`the page has no text for the kind ${i.kind}`);
        const names = (await ctx.deps.control.names?.of(i.tenant, i.sentBy as never)) ?? {};
        const given = await kind.gives(i, lang);
        if (typeof given === "string") return show({ is: given });
        const buttons =
          `<div class="actions"><button type="submit" class="primary" name="decision" value="accept" data-busy="${escapeHtml(w.accepting)}">${escapeHtml(w.accept)}</button>` +
          `<button type="submit" name="decision" value="decline">${escapeHtml(w.decline)}</button></div>`;
        return send(
          problem === undefined ? 200 : 400,
          [
            title(w),
            ...(problem === undefined ? [] : [note(problem, true)]),
            names.userName === undefined ? note(w.noName, true) : said(w.from, names.userName),
            ...(names.name === undefined ? [] : [said(w.tenant, names.name)]),
            ...given.lines.map((l) => said(l.label, l.value)),
            ...(given.notes ?? []).map((n) => note(n)),
            said(w.until, `${i.expiresAt.slice(0, 16).replace("T", " ")} UTC`),
            said(w.you, who.name),
            note([w.seesName, w.notYet].join(lang === "zh" ? "" : " ")),
            await formOf(buttons),
          ].join("\n"),
          account,
        );
      }
    }
  };
  const look = () => ctx.invitations.service.look(token, who.user);
  if (!TOKEN.test(token)) return show({ is: "gone" });

  const [formToken, decision] = [form.getAll("form_token"), form.getAll("decision")];
  // Handed over by the script: no answer yet.
  if (formToken.length === 0 && decision.length === 0) return show(await look());
  if (
    formToken.length !== 1 ||
    decision.length !== 1 ||
    !["accept", "decline", "switch"].includes(decision[0] as string)
  ) {
    return errorPage(res, t, 400, t.errors.form);
  }
  const used = await ctx.deps.store.useForm(
    tokenHash(formToken[0] as string),
    formBinding(who.session, token, who.name),
    ctx.now(),
  );
  if (!used) return show(await look(), w.again);
  if (decision[0] === "switch") return login(true);
  if (decision[0] === "decline") {
    return send(200, `${title(w)}<p class="sub" data-done>${escapeHtml(w.declined)}</p>`, {});
  }
  return show(await ctx.invitations.service.accept(token, who.user, who.name));
}
