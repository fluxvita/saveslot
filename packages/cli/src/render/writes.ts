// The receipt of `saveslot record write`, `record undo` and `record upsert` (06-cli §4.7, §6.1):
// the contract's `WriteResult` in the CLI's words, with what MCP's receipt makes clear (05 §6): saved
// or waiting, the operation number, each op's target, version and fields, what waits for the user,
// the derived values and premises affected, the items superseded. The next steps are written as CLI
// commands. Stored values and names go inside the boundary.

import type { WriteResult, WriteToolName } from "@fluxvita/saveslot-client";
import { droppedLines, premiseAffectedLines } from "./pending.ts";
import { OP, type OpUnit, RECORD } from "./reminders.ts";
import { warningsAndNotices } from "./results.ts";
import { join, type Line, num, type Part, t, untrusted, viewLine } from "./text.ts";
import {
  actorOf,
  arr,
  count,
  fieldOf,
  fieldValue,
  idOf,
  int,
  isObj,
  obj,
  op,
  periodOf,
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

/**
 * One op's line: its index, intent, target and version; how an op by source key came out. A record
 * of `record upsert` is "record n", by its index in `records`, as MCP says it (05 §6).
 */
function opLines(x: unknown, i: number, one: OpUnit): Line[] {
  const o = obj(x);
  // A replay's op by source key that entered no event then (05 §6 «Replay»), as MCP says it.
  if (o["target"] === undefined)
    return [
      t`  ${one.one} ${num(int(o["op_index"]) ?? i)}: unchanged or skipped then; its details were not recorded`,
    ];
  const outcome = o["outcome"] !== undefined ? t` · ${untrusted(String(o["outcome"]))}` : [];
  const skipped =
    o["skip_reason"] !== undefined ? t` (${untrusted(String(o["skip_reason"]))})` : [];
  const ver = o["ver"] !== undefined ? t` · ver ${idOf(o["ver"])}` : [];
  const out: Line[] = [
    t`  ${one.one} ${num(i)}: ${untrusted(String(o["intent"] ?? ""))} ${targetOf(o["target"])}${ver}${outcome}${skipped}`,
  ];
  const fields = Object.entries(obj(o["fields"]));
  if (fields.length > 0)
    out.push(
      t`    ${join(
        fields.map(([f, r]) => fieldResult(f, r)),
        t`, `,
      )}`,
    );
  // An undo's parts left as they are, changed since by a later write (04-contract-types §5.1).
  const undo = obj(o["undo"]);
  for (const k of arr(undo["skipped_superseded"])) {
    const x = obj(k);
    const valid = x["valid"] !== undefined ? t` (${periodOf(x["valid"])})` : [];
    out.push(
      t`    skipped ${fieldOf(x["field"])}${valid}: changed since by ${op(x["by"])} (${actorOf(x["actor"])}), no longer what ${op(undo["of"])} wrote; to undo it too, run the undo again with "include_later": true (it will wait for the user's confirmation)`,
    );
  }
  out.push(...droppedLines(undo, t`    not written back`));
  // The later writes undone with it; while the undo awaits confirmation, its item lists them.
  const awaits = fields.some(([, r]) =>
    (Array.isArray(r) ? r : [r]).some((v) => obj(v)["result"] === "awaiting"),
  );
  for (const l of awaits ? [] : arr(undo["reverted_later"])) {
    const x = obj(l);
    out.push(
      t`    also undoes ${op(x["seq"])} (${actorOf(x["actor"])}): ${join(arr(x["fields"]).map(fieldOf), t`, `)}`,
    );
  }
  return out;
}

/** The receipt of a write the CLI sent with a tool's arguments. */
export function writeReceipt(r: WriteResult, tool?: WriteToolName): Line[] {
  const x = r as unknown as R;
  const ops = arr(x["ops"]);
  const one = tool === "record_upsert" ? RECORD : OP;
  const many = t`${num(ops.length)} ${one.many}`;
  const out: Line[] = [
    x["replayed"] === true
      ? t`Already recorded as ${op(x["seq"])}; nothing new was recorded`
      : x["seq"] === undefined
        ? t`Nothing was recorded (${many})`
        : x["status"] === "pending"
          ? t`Recorded as ${op(x["seq"])}, part of it waiting for the user's decision (${many}, schema v${count(x["sv"])})`
          : t`Saved as ${op(x["seq"])} (${many}, schema v${count(x["sv"])})`,
    ...viewLine(x),
  ];
  ops.forEach((o, i) => {
    out.push(...opLines(o, i, one));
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
  return [...out, ...warningsAndNotices(r, one)];
}
