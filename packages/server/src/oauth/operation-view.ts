// What the confirmation page shows of a pending operation, and of its result (docs/spec/
// 13-web-viewer/08-reverification.md «The confirmation page»). Everything is HTML with every value
// escaped. What someone typed elsewhere (a connection's name, a slot's) is set apart: on one line,
// cut when long, its direction isolated, so that it reads neither as the page's words nor out of
// its place.

import type { ShareChanges } from "@fluxvita/saveslot-contract";
import {
  escapeHtml,
  type PendingOperation,
  type RecordedParams,
  type RecordedRange,
  type RecordedShare,
  type RecordedSlot,
} from "@fluxvita/saveslot-service";
import type { OperationTexts } from "./operation-texts.ts";

/** The longest name shown whole, in characters. */
export const NAME_SHOWN = 80;

/**
 * A name typed elsewhere: line breaks and controls as spaces, the characters that turn the reading
 * direction or have no width left out, cut at `NAME_SHOWN`, which is said.
 */
export function typedName(t: OperationTexts, raw: string): string {
  const line = [
    ...raw
      .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
      .replace(/\p{Cf}/gu, "")
      .trim(),
  ];
  const cut = line.length > NAME_SHOWN;
  const text = escapeHtml(cut ? `${line.slice(0, NAME_SHOWN).join("")}…` : line.join(""));
  return `<bdi>${text}</bdi>${cut ? ` (${escapeHtml(t.shortened(line.length))})` : ""}`;
}

const row = (term: string, html: string) => `<dt>${escapeHtml(term)}</dt><dd>${html}</dd>`;
const list = (items: readonly string[]) => `<ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul>`;

const rangeHtml = (t: OperationTexts, r: RecordedRange): string =>
  r === "all" ? escapeHtml(t.allSlots) : list(r.map((s) => typedName(t, s.name)));

/** What a change of policy adds and takes away, against the policy it was asked for on. */
function policyHtml(t: OperationTexts, p: RecordedParams["policy.set"]): string {
  const out: string[] = [];
  const texts = (x: unknown) => (Array.isArray(x) ? x.map(String) : []);
  const was = p.policy as unknown as Readonly<Record<string, unknown>>;
  if (p.set["auto_apply"] !== undefined) {
    const [to, from] = [texts(p.set["auto_apply"]), texts(was["auto_apply"])];
    const codes = (xs: string[]) => list(xs.map((x) => `<code>${escapeHtml(x)}</code>`));
    const [more, fewer] = [
      to.filter((x) => !from.includes(x)),
      from.filter((x) => !to.includes(x)),
    ];
    if (more.length > 0) out.push(row(t.autoAdded, codes(more)));
    if (fewer.length > 0) out.push(row(t.autoRemoved, codes(fewer)));
  }
  const say = (s: string) => out.push(`<dd>${escapeHtml(s)}</dd>`);
  const undo = p.set["undo_revoke_others"];
  if (undo !== undefined && undo !== (was["undo_revoke_others"] ?? "apply"))
    say(undo === "user_confirms" ? t.undoConfirms : t.undoApplies);
  const only = p.set["user_session_only"];
  const count = (x: unknown) => (Array.isArray(x) ? x.length : 0);
  if (only !== undefined && count(only) !== count(was["user_session_only"]))
    say(count(only) > 0 ? t.inPerson : t.anyone);
  return out.join("");
}

/** The other account of a share being confirmed, read when it is shown. */
export interface OtherAccount {
  readonly account?: string;
  readonly code?: string;
  /** It could not be read just now. */
  readonly unread?: true;
}

/** Text on several lines, whole: nothing cut, and nothing in it that turns the reading direction. */
const whole = (raw: string) =>
  `<pre><bdi>${escapeHtml(raw.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, ""))}</bdi></pre>`;

/** A declaration to compare: a query's SQL as it is written, the rest of it below. */
function declared(t: OperationTexts, x: Readonly<Record<string, unknown>> | undefined): string {
  if (x === undefined) return `<p>${escapeHtml(t.share.absent)}</p>`;
  const { sql, ...rest } = x;
  return [
    ...(typeof sql === "string" ? [whole(sql)] : []),
    ...(Object.keys(rest).length > 0 ? [whole(JSON.stringify(rest, null, 2))] : []),
  ].join("");
}

function changesHtml(t: OperationTexts, c: ShareChanges): string {
  const s = t.share;
  const both = (
    title: string,
    x: { before?: Record<string, unknown>; after?: Record<string, unknown> },
  ) =>
    `<div class="compare"><p>${typedName(t, title)}</p><h3>${escapeHtml(s.before)}</h3>${declared(t, x.before)}<h3>${escapeHtml(s.after)}</h3>${declared(t, x.after)}</div>`;
  const columns = (xs: ShareChanges["columns_added"]) =>
    list(xs.map((x) => typedName(t, `${x.query}.${x.column}`)));
  return [
    `<h2>${escapeHtml(s.changes)}</h2>`,
    ...(c.queries.length > 0 ? [`<p><strong>${escapeHtml(s.moreRows)}</strong></p>`] : []),
    ...c.queries.map((q) => both(s.query(q.name), q)),
    ...c.params.map((q) => both(s.param(q.name), q)),
    "<dl>",
    ...(c.columns_added.length > 0 ? [row(s.columnsAdded, columns(c.columns_added))] : []),
    ...(c.columns_removed.length > 0 ? [row(s.columnsRemoved, columns(c.columns_removed))] : []),
    ...(c.tables.length > 0
      ? [
          row(
            s.tables,
            list(
              c.tables.map(
                (x) => `${typedName(t, x.name ?? x.table)}: ${escapeHtml(x.changed.join(", "))}`,
              ),
            ),
          ),
        ]
      : []),
    "</dl>",
    ...(c.timezone === true ? [`<p>${escapeHtml(s.timezone)}</p>`] : []),
  ].join("");
}

/** What sharing the Artifact gives, and to whom when that is being confirmed. */
function shareHtml(t: OperationTexts, x: RecordedShare, to?: OtherAccount): string {
  const s = t.share;
  const who =
    to === undefined
      ? ""
      : to.account === undefined
        ? `<dd><strong>${escapeHtml(to.unread === true ? s.unread : s.nobody)}</strong></dd>`
        : `${row(s.account, typedName(t, to.account))}${
            to.code === undefined
              ? ""
              : `${row(s.code, `<code>${escapeHtml(to.code)}</code>`)}<dd>${escapeHtml(s.codeHint)}</dd>`
          }`;
  return `<dl>${who}${row(s.artifact, `${typedName(t, x.artifact.title)} <code>${escapeHtml(x.artifact.id)}</code>`)}${row(
    t.slot,
    typedName(t, x.slot.name),
  )}${row(
    s.columns,
    list(
      Object.entries(x.columns).map(
        ([q, cs]) => `${typedName(t, q)}: ${cs.map((c) => typedName(t, c)).join(", ")}`,
      ),
    ),
  )}${row(
    s.params,
    x.params.length === 0 ? escapeHtml(s.noParams) : list(x.params.map((n) => typedName(t, n))),
  )}</dl>`;
}

/**
 * The parameters recorded, as a `dl`; `scope` words a permission. `other`: who a share being
 * confirmed is for.
 */
export function operationParams(
  t: OperationTexts,
  p: PendingOperation,
  scope: (s: string) => string,
  other: OtherAccount = {},
): string {
  const params = p.params as unknown;
  switch (p.kind) {
    case "connections.issue": {
      const x = params as RecordedParams["connections.issue"];
      return `<dl>${row(t.name, typedName(t, x.name))}${row(
        t.permissions,
        list(x.scopes.map((s) => escapeHtml(scope(s)))),
      )}${row(t.slots, rangeHtml(t, x.slots))}</dl>`;
    }
    case "connections.update": {
      const x = params as RecordedParams["connections.update"];
      const had = new Set(x.from === "all" ? [] : x.from.map((s: RecordedSlot) => s.id));
      const added = x.slots === "all" ? "all" : x.slots.filter((s) => !had.has(s.id));
      return `<dl>${row(t.name, `${typedName(t, x.name)} <code>${escapeHtml(x.id)}</code>`)}${row(
        t.added,
        rangeHtml(t, added),
      )}${added === "all" ? "" : row(t.slots, rangeHtml(t, x.slots))}</dl>`;
    }
    case "policy.set": {
      const x = params as RecordedParams["policy.set"];
      return `<dl>${row(t.slot, typedName(t, x.slot.name))}${policyHtml(t, x)}</dl>`;
    }
    case "export": {
      const x = params as RecordedParams["export"];
      const said = [
        ...(x.after_seq !== undefined ? [t.exportAfter(x.after_seq)] : []),
        ...(x.include_pending_deletion ? [t.exportPending] : []),
      ];
      return said.length === 0 ? "" : list(said.map(escapeHtml));
    }
    case "artifact.share_invite":
      return shareHtml(t, params as RecordedParams["artifact.share_invite"]);
    case "artifact.share_confirm": {
      const x = params as RecordedParams["artifact.share_confirm"];
      return `${shareHtml(t, x, other)}${x.changes === undefined ? "" : changesHtml(t, x.changes)}`;
    }
  }
}

/** Something given only on this page, once: a new token, or a link of a kind added later. */
export const shownOnce = (t: OperationTexts, label: string, value: string, lost: string): string =>
  `<div class="once"><p><strong>${escapeHtml(t.once)}</strong></p><dl>${row(label, `<code>${escapeHtml(value)}</code>`)}</dl><p>${escapeHtml(lost)}</p></div>`;

/** What it came to, for the page after the `POST`. */
export function operationResult(t: OperationTexts, p: PendingOperation, result: unknown): string {
  const done = `<p role="status">${escapeHtml(t.done)}</p>`;
  if (p.kind === "artifact.share_invite") {
    const { artifact } = p.params as unknown as RecordedParams["artifact.share_invite"];
    const { link } = result as { readonly link: string };
    return `${done}<dl>${row(t.share.artifact, typedName(t, artifact.title))}</dl>${shownOnce(t, t.share.link, link, t.share.lostLink)}`;
  }
  if (p.kind === "artifact.share_confirm") {
    // The share as it is now, its account with it.
    const { artifact } = p.params as unknown as RecordedParams["artifact.share_confirm"];
    const { account } = result as { readonly account?: string };
    return `${done}<dl>${row(t.share.artifact, typedName(t, artifact.title))}${
      account === undefined ? "" : row(t.share.account, typedName(t, account))
    }</dl>`;
  }
  if (p.kind !== "connections.issue") return `${done}${operationParams(t, p, String)}`;
  const { token } = result as { readonly token: string };
  const { name } = p.params as unknown as RecordedParams["connections.issue"];
  return `${done}<dl>${row(t.name, typedName(t, name))}</dl>${shownOnce(t, t.token, token, t.lostToken)}`;
}
