// The receipt of `saveslot record write`, `record undo` and `record upsert` (06-cli §4.7, §6.1):
// the contract's `WriteResult` in the CLI's words, with what MCP's receipt makes clear (05 §6): saved
// or waiting, the operation number, each op's target, version and fields, what waits for the user,
// the derived values and premises affected, the items superseded. The next steps are written as CLI
// commands. Stored values and names go inside the boundary.

import type { WriteResult } from "@fluxvita/saveslot-client";
import { premiseAffectedLines } from "./pending.ts";
import { warningsAndNotices } from "./results.ts";
import { join, type Line, num, type Part, t, untrusted, viewLine } from "./text.ts";
import {
  arr,
  count,
  fieldOf,
  fieldValue,
  idOf,
  int,
  isObj,
  obj,
  op,
  type R,
  targetOf,
} from "./values.ts";

/** A field's result: its code, and the value before and after when it took effect. */
function fieldResult(f: string, x: unknown): Part[] {
  const parts = (Array.isArray(x) ? x : [x]).map((r) => {
    const v = obj(r);
    const what = untrusted(String(v["result"] ?? ""));
    if (v["result"] !== "applied") return [what];
    const before = v["before"] !== undefined ? t`${fieldValue(v["before"])} → ` : [];
    return v["after"] !== undefined ? t`${before}${fieldValue(v["after"])}` : [what];
  });
  return t`${fieldOf(f)} ${join(parts, t`; `)}`;
}

/** One op's line: its index, intent, target and version; how an op by source key came out. */
function opLines(x: unknown, i: number): Line[] {
  const o = obj(x);
  // A replay's op by source key that entered no event then (05 §6 «Replay»), as MCP says it.
  if (o["target"] === undefined)
    return [
      t`  op ${num(int(o["op_index"]) ?? i)}: unchanged or skipped then; its details were not recorded`,
    ];
  const outcome = o["outcome"] !== undefined ? t` · ${untrusted(String(o["outcome"]))}` : [];
  const skipped =
    o["skip_reason"] !== undefined ? t` (${untrusted(String(o["skip_reason"]))})` : [];
  const ver = o["ver"] !== undefined ? t` · ver ${idOf(o["ver"])}` : [];
  const out: Line[] = [
    t`  op ${num(i)}: ${untrusted(String(o["intent"] ?? ""))} ${targetOf(o["target"])}${ver}${outcome}${skipped}`,
  ];
  const fields = Object.entries(obj(o["fields"]));
  if (fields.length > 0)
    out.push(
      t`    ${join(
        fields.map(([f, r]) => fieldResult(f, r)),
        t`, `,
      )}`,
    );
  return out;
}

/** The receipt of a write the CLI sent with a tool's arguments. */
export function writeReceipt(r: WriteResult): Line[] {
  const x = r as unknown as R;
  const ops = arr(x["ops"]);
  const out: Line[] = [
    x["replayed"] === true
      ? t`Already recorded as ${op(x["seq"])}; nothing new was recorded`
      : x["seq"] === undefined
        ? t`Nothing was recorded (${num(ops.length)} ops)`
        : x["status"] === "pending"
          ? t`Recorded as ${op(x["seq"])}, part of it waiting for the user's decision (${num(ops.length)} ops, schema v${count(x["sv"])})`
          : t`Saved as ${op(x["seq"])} (${num(ops.length)} ops, schema v${count(x["sv"])})`,
    ...viewLine(x),
  ];
  ops.forEach((o, i) => {
    out.push(...opLines(o, i));
  });
  const keys = obj(x["external_key_summary"]);
  if (isObj(x["external_key_summary"])) {
    // A replay leaves out the counts its log does not hold (04-contract-types §5.1): not 0.
    const n = (f: string) => num(int(keys[f]) ?? 0);
    const unchanged = keys["unchanged"] === undefined ? [] : t`, ${n("unchanged")} unchanged`;
    const skipped = keys["skipped"] === undefined ? [] : t`, ${n("skipped")} skipped`;
    out.push(
      t`  by source key: ${n("created")} created, ${n("updated")} updated${unchanged}, ${n("pending")} waiting${skipped}`,
    );
  }
  const derived = arr(x["derived"]);
  if (derived.length > 0)
    out.push(t`  derived values changed: ${num(int(x["derived_total"]) ?? derived.length)}`);
  out.push(...premiseAffectedLines(x));
  for (const p of arr(x["pending"])) {
    const q = obj(p);
    // A replayed receipt says how each item stands now: one closed since waits for no one.
    if (q["state"] === "resolved" || q["state"] === "superseded") {
      const how =
        q["state"] === "superseded"
          ? t`superseded`
          : q["decision"] !== undefined
            ? t`resolved with ${untrusted(String(q["decision"]))}`
            : t`resolved`;
      out.push(
        t`  ${idOf(q["id"])} (${untrusted(String(q["type"] ?? ""))}) has been ${how} since; nothing is left to decide`,
      );
      continue;
    }
    out.push(
      t`  waiting for the user: ${idOf(q["id"])} (${untrusted(String(q["type"] ?? ""))}, ${untrusted(String(q["reason"] ?? ""))}); see saveslot pending show ${idOf(q["id"])}`,
    );
  }
  for (const s of arr(x["superseded"])) {
    const q = obj(s);
    out.push(t`  superseded ${idOf(q["item"])} (${untrusted(String(q["reason"] ?? ""))})`);
  }
  if (x["seq"] !== undefined && x["replayed"] !== true) {
    out.push(
      t`To take it back: saveslot record undo --args with the table, the row or entity, and "undo": ${num(int(x["seq"]) ?? 0)}`,
    );
  }
  return [...out, ...warningsAndNotices(r)];
}
