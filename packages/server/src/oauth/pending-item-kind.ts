// The kind `pending_item` of the confirmation page for the user in person (docs/spec/05-surfaces.md
// «Confirmation page for the user in person»): an item only the user themselves may confirm
// (04-contract-types `user_session_only`). Its object is the item's ID, its version the `item_ver`.
//
// - Shown: the item's detail as `pending_show` gives it (the value in effect, the proposal or the
//   candidates, whose values confirming would remove), read with the user's session; the connection
//   that was shown the address and the writer of the write in the item, both named when they
//   differ; what a writer wrote marked as theirs. The choices: the decisions of `user_session_only`,
//   and `reject` where the item takes it, one button a candidate for `take_candidate`.
// - Executed: `resolve` with the user's session, bound to the token's `item_ver`. A mismatch
//   (`confirmation_mismatch`) gives the `item_ver` now, for which the page issues a new token and
//   shows the item again; a closed item says how it was closed, and no token is issued.
// - It does not need a fresh login: an Agent starts it over MCP, and the user submits it with its
//   content in front of them.

import { byPrincipalKind, ContractError, escapeHtml, WEB_ISSUER } from "@fluxvita/saveslot-service";
import type {
  ConfirmationKindHandler,
  KindCall,
  KindChoice,
  KindOutcome,
  KindView,
} from "./confirm-kinds.ts";
import type { ConfirmTexts } from "./confirm-texts.ts";

type R = Readonly<Record<string, unknown>>;

const obj = (x: unknown): R =>
  x !== null && typeof x === "object" && !Array.isArray(x) ? (x as R) : {};
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const str = (x: unknown): string => (typeof x === "string" ? x : x === undefined ? "" : String(x));

/** The decisions the page may take for this kind: those `user_session_only` can list, and `reject`. */
const CHOOSABLE: ReadonlySet<string> = new Set([
  "confirm",
  "take_candidate",
  "take_previous",
  "revoke",
  "reject",
]);

/** An actor as the page names it: its name, else its ID. */
const actorName = (a: unknown): string => str(obj(a)["name"]) || str(obj(a)["id"]) || "?";
const actorId = (a: unknown): string => str(obj(a)["id"]);

/** A value as written: a number or text with its unit, else its JSON. */
function valueText(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
  const o = obj(v);
  if ("value" in o) {
    const unit = typeof o["unit"] === "string" ? ` ${o["unit"]}` : "";
    return `${valueText(o["value"])}${unit}`;
  }
  return JSON.stringify(v);
}

const intervalText = (x: unknown): string => {
  const i = obj(x);
  if (!("valid_from" in i) && !("valid_to" in i)) return "";
  return ` [${str(i["valid_from"]) || "…"} – ${str(i["valid_to"]) || "…"})`;
};

const op = (seq: unknown) => `#${str(seq)}`;

/** Field values as a list, escaped. */
function valuesHtml(values: unknown): string {
  const entries = Object.entries(obj(values));
  if (entries.length === 0) return "<p>—</p>";
  return `<ul>${entries
    .map(([f, v]) => `<li>${escapeHtml(f)}: ${escapeHtml(valueText(v))}</li>`)
    .join("")}</ul>`;
}

/** What a writer wrote, marked as theirs. */
const writtenBy = (t: ConfirmTexts, actor: unknown, html: string) =>
  `<div><p>${escapeHtml(t.item.agentText(actorName(actor)))}</p>${html}</div>`;

/** A side read at a version: its values, or its spans. */
function sideHtml(side: unknown): string {
  const s = obj(side);
  if (Array.isArray(s["spans"])) {
    return `<ul>${arr(s["spans"])
      .map((sp) => {
        const x = obj(sp);
        const by = x["actor"] !== undefined ? ` (${actorName(x["actor"])})` : "";
        return `<li>${escapeHtml(intervalText(x["valid"]).trim())}${escapeHtml(by)}${valuesHtml(x["values"])}</li>`;
      })
      .join("")}</ul>`;
  }
  return valuesHtml(s["values"]);
}

export function impactHtml(t: ConfirmTexts, impact: unknown): string {
  const i = obj(impact);
  const parts: string[] = [];
  const over = arr(i["overwritten"]).map(obj);
  if (over.length > 0) {
    parts.push(
      `<h3>${escapeHtml(t.item.removes)}</h3><ul>${over
        .map(
          (x) =>
            `<li>${escapeHtml(`${str(x["field"])}${intervalText(x["valid"])}: ${valueText(x["value"])} — ${actorName(x["actor"])}, ${op(x["seq"])}`)}</li>`,
        )
        .join("")}</ul>`,
    );
  }
  const gaps = arr(i["filled_gaps"]).map(obj);
  if (gaps.length > 0) {
    parts.push(
      `<p>${escapeHtml(t.item.fills)}</p><ul>${gaps
        .map((g) => {
          // One per field and stretch (04-contract-types `AwaitingImpact.filled_gaps`), named as
          // the overwritten values are; a whole row on a table without time has no field.
          const where =
            g["field"] !== undefined
              ? `${str(g["field"])}${intervalText(g["valid"]) || " —"}`
              : intervalText(g["valid"]).trim() || "—";
          const by = g["revoked_by"] !== undefined ? ` (${op(g["revoked_by"])})` : "";
          return `<li>${escapeHtml(`${where}${by}`)}</li>`;
        })
        .join("")}</ul>`,
    );
  }
  const reverted = arr(i["reverted"]).map(obj);
  if (reverted.length > 0) parts.push(revertedHtml(t, reverted));
  return parts.join("\n");
}

const revertedHtml = (t: ConfirmTexts, xs: readonly R[]) =>
  `<h3>${escapeHtml(t.item.revertedWrites)}</h3><ul>${xs
    .map(
      (x) =>
        `<li>${escapeHtml(`${op(x["seq"])} — ${actorName(x["actor"])} (${arr(x["fields"]).map(str).join(", ")})`)}</li>`,
    )
    .join("")}</ul>`;

/** The item's own elements, by its type. */
function bodyHtml(t: ConfirmTexts, d: R): string {
  const parts: string[] = [];
  const target = obj(d["target"]);
  if (target["table"] !== undefined) {
    parts.push(`<p>${escapeHtml(t.item.target(str(target["table"]), str(target["row"])))}</p>`);
  }
  if (d["type"] === "awaiting_confirmation") {
    parts.push(`<h2>${escapeHtml(t.item.current)}</h2>`, sideHtml(d["current"]));
    const p = obj(d["proposal"]);
    const proposed =
      p["revert"] !== undefined
        ? `<p>${escapeHtml(t.item.reverts(op(obj(p["revert"])["undo"])))}</p>`
        : p["set"] === null
          ? `<p>${escapeHtml(t.item.revokes)}</p>`
          : valuesHtml(p["set"]);
    parts.push(
      `<h2>${escapeHtml(`${t.item.proposal}${intervalText(p["valid"])} (${op(p["seq"])})`)}</h2>`,
      writtenBy(t, p["actor"], proposed),
      impactHtml(t, d["impact"]),
    );
  } else if (d["type"] === "conflict") {
    const e = obj(d["effective"]);
    parts.push(
      `<h2>${escapeHtml(t.item.effective)}</h2>`,
      e["actor"] !== undefined ? writtenBy(t, e["actor"], sideHtml(e)) : sideHtml(e),
    );
    for (const c of arr(d["candidates"]).map(obj)) {
      const values =
        c["values"] === undefined
          ? `<p>${escapeHtml(t.item.revokes)}</p>`
          : valuesHtml(c["values"]);
      parts.push(
        `<h2>${escapeHtml(`${t.item.candidate(str(c["index"]))}${intervalText(c["valid"])} (${op(c["seq"])})`)}</h2>`,
        writtenBy(t, c["actor"], values),
      );
      const impact = obj(d["candidate_impact"])[str(c["index"])];
      if (impact !== undefined) parts.push(impactHtml(t, impact));
    }
    parts.push(`<h2>${escapeHtml(t.item.previous)}</h2>`, sideHtml(d["previous"]));
    const reverted = arr(d["reverted_by_previous"]).map(obj);
    if (reverted.length > 0) parts.push(revertedHtml(t, reverted));
  } else if (d["type"] === "flagged") {
    parts.push(valuesHtml(d["matched_values"]));
    const related = arr(d["related"]).map(obj);
    if (related.length > 0) {
      parts.push(
        `<h2>${escapeHtml(t.item.related)}</h2><ul>${related
          .map((x) => `<li>${escapeHtml(`${str(x["table"])} ${str(x["row"])}`)}</li>`)
          .join("")}</ul>`,
      );
    }
  } else if (d["type"] === "schema_change") {
    // The slot's structure as the draft changes it (decision record
    // schema-change-confirm-by-user-session.md §3): each change, its target, whether it loses data.
    const lines = arr(d["changes"])
      .map(obj)
      .map((c) => {
        const tg = obj(c["target"]);
        const target =
          tg["slot"] === true
            ? str(tg["name"])
            : [str(tg["table"]), tg["field"] !== undefined ? str(tg["field"]) : ""]
                .filter((x) => x !== "")
                .join(".");
        const loses = c["destructive"] === true ? ` (${t.item.losesData})` : "";
        return `<li>${escapeHtml(`${t.item.change(str(c["change"]), target)}${loses}`)}</li>`;
      });
    parts.push(
      `<h2>${escapeHtml(t.item.schemaChanges(str(d["draft"]), str(d["target_sv"])))}</h2>`,
      `<ul>${lines.join("")}</ul>`,
      `<p>${escapeHtml(t.item.rowsAffected(str(obj(d["impact"])["rows_affected"])))}</p>`,
    );
  } else {
    parts.push(`<pre>${escapeHtml(JSON.stringify(d, null, 2))}</pre>`);
  }
  return parts.join("\n");
}

/** Who wrote the write in the item: the proposer, the candidates' writers, or who opened it. */
function writersOf(d: R): unknown[] {
  if (d["type"] === "awaiting_confirmation") return [obj(d["proposal"])["actor"]];
  if (d["type"] === "conflict") return arr(d["candidates"]).map((c) => obj(c)["actor"]);
  return [d["opened_by"]];
}

/** How a closed item ended, from a detail or an `item_closed` error's detail. */
function howClosed(t: ConfirmTexts, x: R): string {
  const res = obj(x["resolution"]);
  if (res["decision"] !== undefined) {
    const by = res["actor"] !== undefined ? `, ${actorName(res["actor"])}` : "";
    return `${t.item.resolved(str(res["decision"]))}${by}`;
  }
  if (res["executed"] === true) return t.item.resolved(str(res["reason"]));
  const sup = obj(x["superseded"]);
  if (sup["reason"] !== undefined) return t.item.superseded(str(sup["reason"]));
  return str(x["reason"]) || "—";
}

/** The item's choices for its user, as the page offers them. */
function choicesOf(t: ConfirmTexts, d: R): KindChoice[] {
  const only = arr(d["user_session_only"]).map(str);
  const out: KindChoice[] = [];
  for (const decision of arr(d["decisions"]).map(str)) {
    if (!only.includes(decision) && decision !== "reject") continue;
    const label = t.item.decision[decision] ?? decision;
    if (decision === "take_candidate") {
      for (const c of arr(d["candidates"]).map(obj)) {
        out.push({
          value: `take_candidate:${str(c["index"])}`,
          label: `${label} (${t.item.candidate(str(c["index"]))})`,
        });
      }
    } else out.push({ value: decision, label });
  }
  return out;
}

async function show(c: KindCall): Promise<KindView> {
  const t = c.t;
  let d: R;
  try {
    d = obj(await c.run("pending", { id: c.entry.object }));
  } catch (e) {
    if (e instanceof ContractError && e.code === "not_found") {
      return { open: false, html: `<p>${escapeHtml(t.gone)}</p>` };
    }
    throw e;
  }
  const parts: string[] = [`<p>${escapeHtml(t.item.lead)}</p>`];
  // Who asked, and who wrote the write in it: both named when they differ. Issued to the web
  // viewer, the page says so (13-web-viewer/02-sessions §3).
  const writers = writersOf(d);
  const writtenBy = escapeHtml(t.item.writtenBy([...new Set(writers.map(actorName))].join(", ")));
  const fromViewer = c.entry.issuer === WEB_ISSUER;
  const issuer = fromViewer
    ? ""
    : byPrincipalKind(c.entry.issuer, {
          user: true,
          connection: false,
          member: false,
          system: false,
        })
      ? c.user.name
      : ((await c.nameOf(c.entry.issuer)) ?? c.entry.issuer);
  const same =
    !fromViewer && writers.length > 0 && writers.every((w) => actorId(w) === c.entry.issuer);
  parts.push(
    fromViewer
      ? `<p>${escapeHtml(t.item.fromViewer)} ${writtenBy}</p>`
      : same
        ? `<p>${escapeHtml(t.item.askedAndWrittenBy(issuer))}</p>`
        : `<p>${escapeHtml(t.item.askedBy(issuer))} ${writtenBy}</p>`,
    `<p>${escapeHtml(t.item.what(str(d["type"]), str(d["reason"])))}</p>`,
    `<p>${escapeHtml(t.item.slot(str(d["slot"])))}</p>`,
  );
  if (d["status"] === "open" && d["item_ver"] !== c.entry.version) {
    parts.push(`<p role="alert">${escapeHtml(t.item.changed)}</p>`);
  }
  parts.push(bodyHtml(t, d));
  if (d["status"] !== "open") {
    parts.push(`<p role="alert">${escapeHtml(t.item.closed(howClosed(t, d)))}</p>`);
    return { open: false, html: parts.join("\n") };
  }
  for (const r of arr(d["decisions_refused"]).map(obj)) {
    const decision = str(r["decision"]);
    const why =
      decision === "confirm" && r["reason"] === "first_creation"
        ? t.item.creationNotUndone
        : (decision === "confirm" || decision === "take_previous") &&
            (r["reason"] === "row_left_absent" || r["reason"] === "required_left_empty")
          ? t.item.leftWithout(r["reason"], decision === "confirm", arr(r["fields"]).map(str))
          : t.item.notNow(t.item.decision[decision] ?? decision);
    parts.push(`<p role="alert">${escapeHtml(why)}</p>`);
  }
  const choices = choicesOf(t, d);
  if (choices.length > 0) parts.push(`<p>${escapeHtml(t.item.onlyYou)}</p>`);
  else parts.push(`<p>${escapeHtml(t.item.nothingToChoose)}</p>`);
  return { open: true, html: parts.join("\n"), choices };
}

async function execute(c: KindCall, choice: string): Promise<KindOutcome> {
  const [decision, candidate, ...rest] = choice.split(":");
  if (
    decision === undefined ||
    !CHOOSABLE.has(decision) ||
    rest.length > 0 ||
    (candidate !== undefined &&
      (decision !== "take_candidate" || !/^(0|[1-9][0-9]{0,8})$/.test(candidate)))
  ) {
    return { refused: "invalid_argument" };
  }
  try {
    const result = await c.run("resolve", {
      id: c.entry.object,
      decision,
      item_ver: c.entry.version,
      ...(candidate !== undefined ? { candidate: Number(candidate) } : {}),
    });
    return { done: true, result };
  } catch (e) {
    if (!(e instanceof ContractError)) throw e;
    const detail = obj(e.detail);
    if (e.code === "confirmation_mismatch") {
      const now = str(obj(detail["current"])["item_ver"]);
      return now === "" ? { refused: e.code } : { mismatch: true, version: now };
    }
    if (e.code === "item_closed") {
      return {
        closed: true,
        html: `<p role="alert">${escapeHtml(c.t.item.closed(howClosed(c.t, detail)))}</p>`,
      };
    }
    if (e.code === "not_found") return { closed: true, html: `<p>${escapeHtml(c.t.gone)}</p>` };
    return { refused: e.code };
  }
}

function result(c: KindCall, choice: string): string {
  const decision = choice.split(":")[0] ?? choice;
  return `<p role="status">${escapeHtml(c.t.item.done(c.t.item.decision[decision] ?? decision))}</p>`;
}

export const PENDING_ITEM: ConfirmationKindHandler = {
  kind: "pending_item",
  show,
  execute,
  result,
  renewOnMismatch: true,
};
