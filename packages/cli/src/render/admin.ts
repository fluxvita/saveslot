// The text of `saveslot reads` and `saveslot verify` (docs/zh-CN/spec/06-cli.md §4.8): who read
// what, versions and no values, the connect self-check marked as such; the log's check, each
// problem with where it is.

import {
  type CoveredPeriod,
  type LogVerifyResult,
  READ_OPERATIONS,
  type ReadsListResult,
  type ValuesRepairResult,
} from "@fluxvita/saveslot-client";
import {
  code,
  either,
  handle,
  join,
  type Line,
  name,
  num,
  shellLine,
  shellWord,
  showable,
  t,
  table,
  time,
  untrusted,
} from "./text.ts";
import {
  actorOf,
  arr,
  count,
  idOf,
  int,
  isObj,
  obj,
  op,
  type R,
  rowCount,
  str,
  targetOf,
} from "./values.ts";

const OPERATIONS: ReadonlySet<string> = new Set<string>(READ_OPERATIONS);

/** `saveslot reads` (06 §4.8): each read, newest as given; the self-check of `connect` marked. */
export function readsList(r: ReadsListResult): Line[] {
  const x = r as unknown as R;
  const reads = arr(x["reads"]);
  // A page of them: say it is the latest ones, not all there are.
  const more = str(x["next_cursor"]) !== undefined;
  const out: Line[] = [
    t`${more ? t`the latest ${num(reads.length)} reads (more on the next page)` : t`${num(reads.length)} reads`} · kept since ${time(String(x["covered_since"] ?? ""))}`,
  ];
  // A table dropped since, by its ID too: another may have the name it had.
  const dropped = (x: R) =>
    x["dropped_table"] !== undefined ? t` (dropped, ${idOf(x["dropped_table"])})` : [];
  for (const rd of reads) {
    const e = obj(rd);
    const where =
      e["table"] !== undefined
        ? t`  ${table(String(e["table"]))}${dropped(e)}`
        : e["slot"] !== undefined
          ? t`  slot ${name(String(e["slot"]))}`
          : [];
    const sv = e["sv"] !== undefined ? t` (sv ${count(e["sv"])})` : [];
    const rows = arr(e["rows"]);
    const total = int(e["rows_total"]);
    const rowsRead =
      rows.length > 0
        ? t`  rows ${join(
            rows.map(
              (x) => t`${targetOf(obj(x)["target"])}${dropped(obj(x))} ${op(obj(x)["seq"])}`,
            ),
            t`, `,
          )}${total !== undefined && total > rows.length ? t` (of ${num(total)})` : []}`
        : [];
    const coarse = arr(e["coarse"]);
    const tables =
      coarse.length > 0
        ? t`  whole tables ${join(
            coarse.map(
              (c) =>
                t`${table(String(obj(c)["table"] ?? ""))}${dropped(obj(c))} to ${op(obj(c)["pos"])}`,
            ),
            t`, `,
          )}`
        : [];
    const task = e["task"] !== undefined ? t`  task ${untrusted(String(e["task"]))}` : [];
    const valid = isObj(e["valid"])
      ? t`  at business time ${untrusted(JSON.stringify(e["valid"]))}`
      : [];
    const source = e["source"] !== undefined ? t`  source ${idOf(e["source"])}` : [];
    // A linked table read: how many rows its provider gave (no versions: they have none).
    const fetched =
      typeof e["fetched_rows"] === "number"
        ? t`  ${rowCount(e["fetched_rows"])} fetched from its provider`
        : [];
    // A read made for an Artifact: the read origin the service gave it (06 §4.8 `saveslot reads`).
    const o = isObj(e["origin"]) ? e["origin"] : undefined;
    const origin =
      o !== undefined
        ? t`  for Artifact ${idOf(o["artifact"])} revision ${num(Number(o["rev"]))}${o["trial"] === true ? t` (trial run)` : []}`
        : [];
    // `task` is the caller's word; the mark is the service's own (`selfcheck`), not a guarantee.
    const selfcheck = e["selfcheck"] === true ? t`  self-check (saveslot connect)` : [];
    out.push(
      t`${time(String(e["at"] ?? ""))}  ${actorOf(e["actor"])}  ${code(String(e["operation"] ?? ""), OPERATIONS)}${where}${sv}${rowsRead}${tables}${fetched}${origin}${valid}${source}${task}${selfcheck}`,
    );
  }
  const next = str(x["next_cursor"]);
  if (next !== undefined) out.push(t`next page: the same command with --cursor ${handle(next)}`);
  return out;
}

/**
 * Whether `saveslot verify` found anything: exit 9 then (06 §6.2). The gaps are not counted: the
 * restore event explains each one listed, and a gap none explains is a broken chain (06 §4.8).
 */
export function verifyFound(r: LogVerifyResult): boolean {
  return !r.chain.intact || r.checksum_mismatch.length > 0 || r.index_mismatch.length > 0;
}

/** `saveslot verify` (06 §4.8): events, the chain, each mismatch, removed content, gaps. */
export function logVerified(r: LogVerifyResult): Line[] {
  const x = r as unknown as R;
  const chain = obj(x["chain"]);
  const out: Line[] = [
    t`${num(int(x["events"]) ?? 0)} events · chain ${chain["intact"] === true ? t`intact` : t`broken from ${op(chain["broken_at"])}`}`,
  ];
  for (const m of arr(x["checksum_mismatch"])) {
    out.push(
      t`  checksum does not match: ${op(obj(m)["seq"])} at ${untrusted(String(obj(m)["path"] ?? ""))}`,
    );
  }
  for (const m of arr(x["index_mismatch"])) {
    out.push(t`  index columns differ from the event: ${op(obj(m)["seq"])}`);
  }
  out.push(t`  content removed by deletions: ${num(int(x["removed"]) ?? 0)}`);
  for (const g of arr(x["gaps"])) {
    const gap = obj(g);
    out.push(
      t`  a gap a restore left: after ${op(gap["after"])}, before ${op(gap["before"])} (restore ${op(gap["restore"])})`,
    );
  }
  // Entries deletions carried out before 0.5.0 left behind: not problems (06 §4.8), listed by
  // position only, those to clear naming the deletion that cleared their original.
  const left = obj(x["left_in_entries"]);
  if (left["failed"] === true)
    out.push(t`  entries deletions carried out before 0.5.0 left behind: could not be worked out`);
  const owed = arr(left["owed"]).map(obj);
  const inconsistent = arr(left["inconsistent"]).map(obj);
  if (owed.length > 0 || inconsistent.length > 0) {
    out.push(
      t`  entries deletions carried out before 0.5.0 left behind: ${num(owed.length)} to clear, ${num(inconsistent.length)} inconsistent`,
    );
    for (const e of owed) {
      const by =
        e["deletion"] !== undefined ? t`, deletion ${untrusted(String(e["deletion"]))}` : [];
      out.push(
        t`    to clear: ${op(e["seq"])} at ${untrusted(String(e["path"] ?? ""))} (item ${untrusted(String(e["item"] ?? ""))}${by})`,
      );
    }
    for (const e of inconsistent) {
      out.push(
        t`    inconsistent, reported only: ${op(e["seq"])} at ${untrusted(String(e["path"] ?? ""))} (item ${untrusted(String(e["item"] ?? ""))})`,
      );
    }
  }
  // Copies of a value deletions carried out left behind: not problems either, by position only.
  const values = obj(x["left_values"]);
  if (values["failed"] === true)
    out.push(t`  copies of a deleted value left behind: could not be worked out`);
  const copies = arr(values["left"]).map(obj);
  const untold = arr(values["untold"]).map(obj);
  if (copies.length > 0 || untold.length > 0) {
    out.push(
      t`  copies of a deleted value left behind: ${num(copies.length)} left, ${num(untold.length)} cannot be told; they still go into exports and backups`,
    );
    const at = (c: Record<string, unknown>) =>
      t`${op(c["seq"])} at ${untrusted(String(c["path"] ?? ""))} (${untrusted(String(c["copy"] ?? ""))})`;
    for (const c of copies) out.push(t`    left: ${at(c)}`);
    for (const c of untold)
      out.push(t`    cannot be told, the field was converted since: ${at(c)}`);
  }
  // Blocks deletions of earlier versions had to clear: not problems either, by position only.
  const blocks = obj(x["left_blocks"]);
  if (blocks["failed"] === true)
    out.push(t`  content deletions of earlier versions left: could not be worked out`);
  const leftBlocks = arr(blocks["left"]).map(obj);
  if (leftBlocks.length > 0)
    out.push(
      t`  content deletions of earlier versions left: ${num(leftBlocks.length)}; it still goes into exports and backups; to clear it: saveslot verify --repair`,
      ...leftLines(leftBlocks),
    );
  const notCleared = arr(blocks["kept"]).map(obj);
  const uncheckable = notCleared.filter((b) => b["why"] === "untold");
  const keptBlocks = notCleared.filter((b) => b["why"] !== "untold");
  if (keptBlocks.length > 0)
    out.push(
      t`  hashes of cancelled deletions of earlier versions, not cleared: ${num(keptBlocks.length)}; from one, something short can be found by trying`,
      ...keptBlocks.map(
        (b) =>
          t`    ${op(b["seq"])} at ${untrusted(String(b["path"] ?? ""))}: ${KEPT_WHY[String(b["why"])] ?? untrusted(String(b["why"] ?? ""))}`,
      ),
    );
  if (uncheckable.length > 0)
    out.push(
      t`  hashes of cancelled deletions of which it cannot be told whether they cover deleted content: ${num(uncheckable.length)}; from one that does, something short can be found by trying, and it still goes into exports and backups; saveslot verify --repair does not clear them, as clearing a wrong one cannot be undone`,
      ...uncheckable.map((b) => t`    ${op(b["seq"])} at ${untrusted(String(b["path"] ?? ""))}`),
    );
  // Values that are not what the log gives: not problems of the log (06 §4.8), by ID and name only.
  const differing = obj(x["values"]);
  if (differing["failed"] === true)
    out.push(t`  values that differ from what the log gives: could not be worked out`);
  const wrong = arr(differing["wrong"]).map(obj);
  if (wrong.length > 0) {
    const total = int(differing["wrong_total"]) ?? wrong.length;
    out.push(t`  values that differ from what the log gives: ${num(total)}`);
    for (const w of wrong) {
      const id = w["row"] ?? w["entity"] ?? w["partition"];
      const fields = arr(w["fields"]).map(String).join(", ");
      const why =
        w["blocked"] === "pending_deletion"
          ? t`; a pending deletion touches it: check again once that is carried out or cancelled`
          : w["blocked"] === "not_convertible"
            ? t`; a value of it does not convert to the current definition`
            : [];
      out.push(
        t`    ${untrusted(`${String(w["slot"] ?? "")}.${String(w["table"] ?? "")}`)}${id !== undefined ? t` ${untrusted(String(id))}` : []}: ${w["fields"] === undefined ? t`a derived row too many or missing` : untrusted(fields)}${why}`,
      );
    }
    if (total > wrong.length) out.push(t`    and ${num(total - wrong.length)} more`);
  }
  // Not a problem either: a deletion can rightly do this. Said only where there is something to see.
  const covered = obj(x["covered"]);
  if (covered["failed"] === true)
    out.push(t`  periods where a deletion covered another write: could not be worked out`);
  // Those not certain may be what the user chose, and would be said at every run: `--covered` alone.
  const periods = int(covered["certain"]) ?? 0;
  if (periods > 0)
    out.push(
      t`  periods where a deletion let a choice made in a conflict cover another write: ${num(periods)}; to check them: saveslot verify --covered`,
    );
  const unchecked = arr(differing["unchecked"]).map(obj);
  if (unchecked.length > 0)
    out.push(
      notChecked(
        unchecked.map((u) => ({ slot: String(u["slot"] ?? ""), table: String(u["table"] ?? "") })),
      ),
    );
  const found = verifyFound(r) ? t`problems found` : t`no problems found`;
  if (wrong.length === 0) out.push(found);
  else {
    // The log and the values are said apart: a sound log beside wrong values is not "no problems".
    const total = int(differing["wrong_total"]) ?? wrong.length;
    const how = wrong.some((w) => w["blocked"] === undefined)
      ? t`; to see each and put it right: saveslot verify --repair`
      : [];
    out.push(t`${found} in the log; values that differ from it: ${num(total)}${how}`);
  }
  return out;
}

/** The command that writes a covered value again, as one line for a POSIX shell. */
function writeAgain(p: CoveredPeriod): Line {
  const args = {
    sv: p.sv,
    evidence: [
      {
        kind: "user_message",
        text: `Write ${p.field} again as it was recorded in #${p.covered.seq}`,
      },
    ],
    ops: [
      {
        intent: "update",
        table: `${p.slot}.${p.table}`,
        entity: p.entity,
        ver: p.ver,
        valid_from: p.valid.from,
        // Left out, it would end at the next change.
        valid_to: p.valid.to ?? "open",
        set: { [p.field]: p.covered.value },
      },
    ],
  };
  const argv = ["saveslot", "record", "write", "--args", JSON.stringify(args)];
  const line = argv.map(shellWord).join(" ");
  // Written escaped, it would be another command.
  if (!showable(line))
    return t`    to write it again, give this value to saveslot record write: it holds a character (a quotation mark, a line end, <) no command can be shown with here`;
  // The value is the user's data: inside the boundary for an agent, bare for a person to paste.
  return t`    to write it again: ${either([untrusted(line)], [shellLine(argv)])}`;
}

/** `saveslot verify --covered` (06 §4.8): each period, those that may have read so before apart. */
export function periodsCovered(r: NonNullable<LogVerifyResult["covered"]>): Line[] {
  if ("failed" in r) return [t`these periods could not be worked out`];
  const periods = r.periods ?? [];
  const total = r.total ?? periods.length;
  if (periods.length === 0)
    return [t`no period where a deletion let a choice made in a conflict cover another write`];
  const entry = (p: CoveredPeriod): Line[] => [
    t`  ${untrusted(`${p.slot}.${p.table}`)} ${untrusted(p.entity)}, ${untrusted(p.field)}, ${untrusted(p.valid.from)} to ${untrusted(p.valid.to ?? "…")} (deletion ${untrusted(p.deletion)})`,
    t`    reads now: ${untrusted(shownValue(p.now))}`,
    t`    written by ${op(p.covered.seq)} on ${untrusted(p.covered.at)}: ${untrusted(shownValue(p.covered.value))}`,
    ...(p.certain
      ? [
          p.converted_since === true
            ? t`    the field was converted since; to write the value again, give it in the form the field has now`
            : writeAgain(p),
        ]
      : []),
  ];
  const certain = periods.filter((p) => p.certain);
  const perhaps = periods.filter((p) => !p.certain);
  return [
    t`periods where a deletion let a choice made in a conflict cover another write: ${num(total)}`,
    t`None of them is wrong for that alone: please check which value is right.`,
    ...(certain.length > 0 ? [t`covered by the deletion:`, ...certain.flatMap(entry)] : []),
    ...(perhaps.length > 0
      ? [
          t`these days, or some of them, may have been meant to read so (that the deletion covered them cannot be shown), so no command is given:`,
          ...perhaps.flatMap(entry),
        ]
      : []),
    ...(total > periods.length ? [t`  and ${num(total - periods.length)} more`] : []),
    ...(certain.length > 0
      ? [
          t`The commands need a connection's token (SAVESLOT_TOKEN). After one is run, list again before the next on the same entity: its ver has changed.`,
        ]
      : []),
  ];
}

/** The derived tables whose rule fails on the data as it is, so that their values were not checked. */
const notChecked = (tables: readonly { slot: string; table: string }[]): Line =>
  t`  not checked, the rule fails on the data as it is: ${untrusted(tables.map((u) => `${u.slot}.${u.table}`).join(", "))}`;

const LEFT_KINDS: Readonly<Record<string, Line>> = {
  group_key: t`group keys of derived tables, the deleted text itself`,
  decision: t`hashes of decisions, from which something short can be found by trying`,
  summary: t`hashes of cancelled deletions, from which something short can be found by trying`,
};

/** Why one is not cleared, and what has it cleared. */
const KEPT_WHY: Readonly<Record<string, Line>> = {
  row_deletable: t`once it is cleared, nothing could be deleted any more from a row it opened an item on; once a deletion was carried out on that row, saveslot verify --repair clears it`,
};

/** The blocks left, by kind: where each is and which deletion left it, never what it holds. */
function leftLines(blocks: readonly Record<string, unknown>[]): Line[] {
  const kinds = [...new Set(blocks.map((b) => String(b["kind"] ?? "")))].sort();
  return kinds.flatMap((kind) => [
    t`    ${LEFT_KINDS[kind] ?? untrusted(kind)}:`,
    ...blocks
      .filter((b) => String(b["kind"] ?? "") === kind)
      .map(
        (b) =>
          t`      ${op(b["seq"])} at ${untrusted(String(b["path"] ?? ""))} (deletion ${untrusted(String(b["deletion"] ?? ""))})`,
      ),
  ]);
}

/** A value as it is shown in a repair: none said as such. */
const shownValue = (v: unknown): string =>
  v === null || v === undefined ? "none" : typeof v === "string" ? v : JSON.stringify(v);

/** The entries of `values.repair`: each value as it is and as it is put right. */
function repairEntries(r: ValuesRepairResult): Line[] {
  return r.wrong.flatMap((w): Line[] => {
    const id =
      w.row ??
      w.entity ??
      (w.group !== undefined && Object.keys(w.group).length > 0
        ? Object.values(w.group).map(shownValue).join(", ")
        : w.partition);
    const at = t`  ${untrusted(`${w.slot}.${w.table}`)}${id !== undefined ? t` ${untrusted(id)}` : []}`;
    if (w.blocked === "pending_deletion")
      return [
        t`${at}: left as it is; a pending deletion touches it: run this again once that is carried out or cancelled`,
      ];
    if (w.blocked === "not_convertible")
      return [t`${at}: left as it is; a value of it does not convert to the current definition`];
    if (w.blocked === "rule_failed")
      return [
        t`${at}: left as it is; with it put right, the rule of ${untrusted(w.rule_of ?? "")} fails on the data: change that rule or drop that table, or wait for a pending deletion that touches the data to end, then run this again`,
      ];
    const said =
      w.whole === "extra"
        ? t`${at}: a derived row that should not be there, removed`
        : w.whole === "missing"
          ? t`${at}: a derived row that is missing, added`
          : t`${at}`;
    const seen = new Set(w.values.map((v) => v.field));
    const earlier = (w.fields ?? []).filter((f) => !seen.has(f));
    return [
      said,
      ...w.values.map((v): Line => {
        const span =
          v.valid === undefined || (v.valid.from === null && v.valid.to === null)
            ? []
            : t` (${untrusted(v.valid.from ?? "…")} to ${untrusted(v.valid.to ?? "…")})`;
        return t`    ${untrusted(v.field)}${span}: ${untrusted(shownValue(v.before))} -> ${untrusted(shownValue(v.after))}`;
      }),
      ...(earlier.length > 0
        ? [t`    ${untrusted(earlier.join(", "))}: right now, wrong in the history`]
        : []),
    ];
  });
}

/** `saveslot verify --repair`, before it is confirmed (06 §4.8). */
export function valuesToRepair(r: ValuesRepairResult): Line[] {
  const failing = (r.unchecked ?? []).filter((u) => u.reason === undefined);
  const late = (r.unchecked ?? []).filter((u) => u.reason === "took_too_long");
  const unchecked = [
    ...(failing.length > 0 ? [notChecked(failing)] : []),
    ...(late.length > 0
      ? [
          t`  worked out again once the rows are right; the new values could not be shown first, as working them out took too long: ${untrusted(late.map((u) => `${u.slot}.${u.table}`).join(", "))}`,
        ]
      : []),
  ];
  const left = r.left ?? [];
  const blocks =
    left.length === 0
      ? []
      : [
          t`content deletions of earlier versions left: ${num(left.length)}; clearing it cannot be undone, and a backup made before can then only be restored with this version or a later one, in rare histories not at all: make a new backup right after`,
          ...leftLines(left as unknown as Record<string, unknown>[]),
        ];
  if (r.wrong.length === 0)
    return [
      unchecked.length > 0
        ? t`no value found that differs from what the log gives`
        : t`no value differs from what the log gives`,
      ...unchecked,
      ...blocks,
    ];
  return [
    t`values that differ from what the log gives: ${num(r.wrong.length)}`,
    ...repairEntries(r),
    ...unchecked,
    ...blocks,
  ];
}

/** `saveslot verify --repair`, done: the operations, and what was left as it is. */
export function valuesRepaired(r: ValuesRepairResult): Line[] {
  const left = r.wrong.filter((w) => w.blocked !== undefined);
  return [
    // With nothing but blocks to clear, no value is spoken of.
    ...(r.wrong.length > 0 || (r.repaired ?? []).length > 0
      ? [t`put right: ${num(r.wrong.length - left.length)}`]
      : []),
    ...(r.repaired ?? []).map((x) => t`  ${untrusted(x.slot)}: ${op(x.op)}`),
    ...repairEntries({ wrong: left }),
    ...((r.cleared ?? []).length > 0
      ? [
          t`cleared what deletions of earlier versions left; backups and export files made before still have it`,
          ...(r.cleared ?? []).map(
            (x) => t`  ${untrusted(x.slot)}, deletion ${untrusted(x.deletion)}: ${op(x.op)}`,
          ),
        ]
      : []),
    ...(r.unchecked === undefined
      ? []
      : [
          t`  could not be checked before: ${untrusted(r.unchecked.map((u) => `${u.slot}.${u.table}`).join(", "))}; run saveslot verify again`,
        ]),
  ];
}
