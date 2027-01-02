// The text of `saveslot source find` (docs/zh-CN/spec/06-cli.md §4.7; 04-contract-types §4.6): each
// source a line, newest first (its ID, kind, the correction mark, slot, time, writer and the
// start of its text); one source with its text or file and what it produced. What was stored
// (text, excerpts, a file's name, a writer's name) goes as untrusted text, as in `history` and
// `reads`.

import {
  SOURCE_KINDS,
  SOURCE_LEVELS,
  type SourcesGetResult,
  type SourcesListResult,
  type TombstoneReason,
} from "@fluxvita/saveslot-client";
import { cancelWhen } from "./pending.ts";
import { warningsAndNotices } from "./results.ts";
import { code, handle, join, type Line, name, num, type Part, t, time, untrusted } from "./text.ts";
import { actorOf, arr, idOf, isObj, obj, op, type R, str, targetOf } from "./values.ts";

const KINDS: ReadonlySet<string> = new Set<string>(SOURCE_KINDS);
const LEVELS: ReadonlySet<string> = new Set<string>(SOURCE_LEVELS);
const ROLES: ReadonlySet<string> = new Set(["value", "operation", "interval"]);

/** A file reference: its name, type and size. */
const fileOf = (f: R) =>
  t`file ${untrusted(String(f["name"] ?? ""))} (${untrusted(String(f["mime"] ?? ""))}, ${num(Number(f["size"] ?? 0))} bytes)`;

/** A source pending deletion or removed: its state in place of its content, as MCP says it. */
function deletionOf(d: unknown): Part[] | undefined {
  if (!isObj(d)) return undefined;
  const x = obj(d);
  if (x["state"] === "pending")
    return x["overdue"] === true
      ? t`pending deletion (${idOf(x["item"])}, its grace period ended ${time(String(x["expires_at"] ?? ""))}; not carried out yet)`
      : t`pending deletion (${idOf(x["item"])}, ${cancelWhen(x, x["expires_at"])})`;
  const reason = x["reason"];
  const why =
    typeof reason === "string" && Object.hasOwn(REMOVED_WHY, reason)
      ? REMOVED_WHY[reason as TombstoneReason]()
      : reason !== undefined
        ? [untrusted(String(reason))]
        : undefined;
  return t`deleted (${time(String(x["at"] ?? ""))}${why !== undefined ? t`, ${why}` : []})`;
}

/** Why a source was removed (04-contract-types `TombstoneReason`), as MCP says it. */
const REMOVED_WHY = {
  expiry: () => t`its deletion was carried out`,
  restore_backfill: () => t`deleted before a backup was restored`,
  import_placeholder: () => t`already deleted in the data imported`,
} satisfies Record<TombstoneReason, () => Part[]>;

/** `saveslot source find` / `sources search`: a line a source. */
export function sourcesList(r: SourcesListResult): Line[] {
  const x = r as unknown as R;
  const items = arr(x["sources"]);
  const next = str(x["next_cursor"]);
  // The count, of the total when it differs; latest first when more follow. Not "the latest n": a
  // later page is not (06 §5).
  const total =
    typeof x["total"] === "number" && x["total"] !== items.length ? x["total"] : undefined;
  const out: Line[] = [
    t`${num(items.length)}${total !== undefined ? t` of ${num(total)}` : []} sources${next !== undefined ? t`, latest first (more on the next page)` : []}`,
  ];
  for (const it of items) {
    const s = obj(it);
    const gone = deletionOf(s["deletion"]);
    const said =
      gone !== undefined
        ? t` · ${gone}`
        : s["excerpt"] !== undefined
          ? t` · ${untrusted(String(s["excerpt"]))}`
          : isObj(s["file"])
            ? t` · ${fileOf(obj(s["file"]))}`
            : [];
    out.push(
      t`${idOf(s["id"])} ${code(String(s["kind"] ?? ""), KINDS)}${s["correction"] === true ? t` (correction)` : []} · ${name(String(s["slot"] ?? ""))} · ${time(String(s["recorded_at"] ?? ""))} · ${actorOf(s["actor"])}${said}`,
    );
  }
  // The handle of the next page, as every other list command gives it: without it the text cannot be paged.
  if (next !== undefined) out.push(t`next page: the same command with --cursor ${handle(next)}`);
  // How `--from` and `--to` were read (a moment without an offset: in the slot's time zone).
  return [...out, ...warningsAndNotices(r)];
}

/** `saveslot source get`: one source, its text or file, and what it produced. */
export function sourceDetail(r: SourcesGetResult): Line[] {
  const s = r as unknown as R;
  const out: Line[] = [
    t`${idOf(s["id"])} ${code(String(s["kind"] ?? ""), KINDS)}${s["correction"] === true ? t` (correction)` : []} · ${name(String(s["slot"] ?? ""))} · level ${code(String(s["level"] ?? ""), LEVELS)}`,
    t`  recorded ${time(String(s["recorded_at"] ?? ""))} by ${actorOf(s["actor"])}`,
  ];
  if (s["stated_at"] !== undefined) out.push(t`  stated at ${time(String(s["stated_at"]))}`);
  // Pending deletion or removed: its state, no content (04-contract «sources»).
  const gone = deletionOf(s["deletion"]);
  if (gone !== undefined) out.push(t`  ${gone}`);
  if (s["text"] !== undefined) out.push(t`  text ${untrusted(String(s["text"]))}`);
  if (isObj(s["file"])) {
    const f = obj(s["file"]);
    out.push(t`  ${fileOf(f)} sha256 ${untrusted(String(f["sha256"] ?? ""))}`);
    if (f["origin"] !== undefined) out.push(t`    origin ${untrusted(String(f["origin"]))}`);
    if (f["excerpt"] !== undefined) out.push(t`    excerpt ${untrusted(String(f["excerpt"]))}`);
  }
  const produced = arr(s["produced"]);
  if (produced.length === 0) {
    out.push(t`  produced nothing you can see`);
  } else {
    out.push(t`  produced:`);
    for (const p of produced) {
      const e = obj(p);
      const fields = arr(e["fields"]).map((f) => t`${name(String(f))}`);
      out.push(
        t`    ${targetOf(e["target"])} ${op(e["seq"])} ${fields.length > 0 ? join(fields, t`, `) : t`(the row)`} as ${code(String(e["role"] ?? ""), ROLES)} source`,
      );
    }
    // At most 50 listed, the earliest; no paging (04-contract-types `SourcesGetResult`).
    const total = s["produced_total"];
    if (typeof total === "number" && total > produced.length)
      out.push(t`    ${num(total - produced.length)} more not listed`);
  }
  return out;
}
