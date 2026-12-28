// What the confirmation page shows of a pending operation, and of its result (docs/spec/
// 13-web-viewer/08-reverification.md «The confirmation page»). Everything is HTML with every value
// escaped. What someone typed elsewhere (a connection's name, a slot's) is set apart: on one line,
// cut when long, its direction isolated, so that it reads neither as the page's words nor out of
// its place.

import {
  escapeHtml,
  type PendingOperation,
  type RecordedParams,
  type RecordedRange,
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

/** The parameters recorded, as a `dl`; `scope` words a permission. */
export function operationParams(
  t: OperationTexts,
  p: PendingOperation,
  scope: (s: string) => string,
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
  }
}

/** Something given only on this page, once: a new token, or a link of a kind added later. */
export const shownOnce = (t: OperationTexts, label: string, value: string, lost: string): string =>
  `<p><strong>${escapeHtml(t.once)}</strong></p><dl>${row(label, `<code>${escapeHtml(value)}</code>`)}</dl><p>${escapeHtml(lost)}</p>`;

/** What it came to, for the page after the `POST`. */
export function operationResult(t: OperationTexts, p: PendingOperation, result: unknown): string {
  const done = `<p role="status">${escapeHtml(t.done)}</p>`;
  if (p.kind !== "connections.issue") return `${done}${operationParams(t, p, String)}`;
  const { token } = result as { readonly token: string };
  const { name } = p.params as unknown as RecordedParams["connections.issue"];
  return `${done}<dl>${row(t.name, typedName(t, name))}</dl>${shownOnce(t, t.token, token, t.lostToken)}`;
}
