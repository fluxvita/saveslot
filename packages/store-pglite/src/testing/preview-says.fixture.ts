// Every value a deletion changes has its place in the preview (03-deletion «What the preview and the
// receipt must state»): field by field and day by day, what a reader sees before and after the
// deletion, compared with the lists. A day whose value differs is in exactly one of: the value of
// another write in effect before (`reverted_to`), one that takes effect now (`now_effective`), one
// a choice covers (`now_overridden`), the entity left without a value (`gaps_opened`), the field
// left empty (`after`); and a day listed is a day that differs. A row deleted whole says it all.

import type { planDeletionOf } from "@fluxvita/saveslot-kernel";
import { previewRows, view } from "@fluxvita/saveslot-kernel/testing";
import { expect } from "vitest";

type Plan = Awaited<ReturnType<typeof planDeletionOf>>;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Span = { readonly from: string | null; readonly to: string | null };

const covers = (iv: Span, day: string | null): boolean =>
  day === null
    ? iv.from === null
    : (iv.from === null || iv.from <= day) && (iv.to === null || day < iv.to);
const out = (iv: Any): Span => ({ from: iv.valid_from ?? null, to: iv.valid_to ?? null });
/** An interval as a list gives it; the whole of time on a table without one. */
const listed = (iv: Any): Span => (iv === undefined ? { from: null, to: null } : out(iv));

export interface Said {
  reverted: number;
  later: number;
  revoke: number;
  undo: number;
  effective: number;
  overridden: number;
  opened: number;
  closed: number;
  emptied: number;
}
export const noneSaid = (): Said => ({
  reverted: 0,
  later: 0,
  revoke: 0,
  undo: 0,
  effective: 0,
  overridden: 0,
  opened: 0,
  closed: 0,
  emptied: 0,
});

/** Checks the plan's rows, and counts in `seen` the days each list accounts for. */
export function saysWhatChanges(plan: Plan, seen: Said): void {
  const rows = new Map(
    previewRows(plan).map((x: Any) => [x.target.entity ?? x.target.row, x] as const),
  );
  for (const r of plan.rows as readonly Any[]) {
    const said = rows.get(r.id) as Any;
    if (r.result.outcome === "deleted") continue;
    const [was, is] = [view(r.result.before), view(r.result.replay.state)] as [Any, Any];
    const newly = new Set(
      [...r.result.items.fates].flatMap(([k, f]: [string, Any]) =>
        f.kind === "now_effective" ? [Number(k.split("/")[0])] : [],
      ),
    );
    // The write that said a value: an undo or a resolution gives it back (`carried`).
    const items = r.result.replay.state.items as readonly Any[];
    const saidNow = (by: Any): boolean => {
      if (newly.has(by.event)) return true;
      const x = items.find((i) => i.event === by.event && i.target === by.target && i.k === by.k);
      const from = x?.carried?.[0];
      return from !== undefined && saidNow(from);
    };
    const names = new Map<string, string>(r.table.fields.map((f: Any) => [f.id, f.name]));
    const ids = [...names.keys()];
    const spans: Span[] = [
      ...[was, is].flatMap((v) => [
        ...v.gaps,
        ...Object.values(v.fields).flatMap((xs: Any) => xs.flatMap((x: Any) => x.valid)),
      ]),
    ];
    const days = r.isState
      ? [null, ...new Set(spans.flatMap((s) => [s.from, s.to]).filter((d) => d !== null))].sort()
      : [null];
    const at = (v: Any, f: string, day: string | null) => {
      if (!v.exists || (r.isState && v.gaps.some((g: Span) => covers(g, day)))) return undefined;
      const x = v.fields[f]?.find(
        (s: Any) => !r.isState || s.valid.some((i: Span) => covers(i, day)),
      );
      return x === undefined || x.value === null ? undefined : x;
    };
    const gap = (v: Any, day: string | null) => v.gaps.some((g: Span) => covers(g, day));
    for (const day of days) {
      const opened = (said?.gaps_opened ?? []).some((g: Any) => covers(out(g.valid), day));
      const closed = (said?.gaps_closed ?? []).some((g: Any) => covers(out(g), day));
      if (r.isState) {
        expect({ row: r.id, day, opened }).toEqual({
          row: r.id,
          day,
          opened: !gap(was, day) && gap(is, day),
        });
        expect({ row: r.id, day, closed }).toEqual({
          row: r.id,
          day,
          closed: was.exists && gap(was, day) && !gap(is, day),
        });
      }
      if (opened) seen.opened++;
      if (closed) seen.closed++;
      for (const f of ids) {
        const [then, now] = [at(was, f, day), at(is, f, day)];
        const back = (said?.reverted_to?.[names.get(f) as string] ?? []).filter((x: Any) =>
          covers(listed(x.valid), day),
        );
        const over = r.overridden.some((x: Any) => x.field === f && covers(x.valid, day));
        const differs = JSON.stringify(then?.value) !== JSON.stringify(now?.value);
        const places = [
          ...back.map(() => "reverted_to"),
          ...(over && differs ? ["now_overridden"] : []),
          ...(differs && now !== undefined && saidNow(now.by) ? ["now_effective"] : []),
          ...(differs && opened ? ["gaps_opened"] : []),
          ...(differs && now === undefined && !opened && !over ? ["emptied"] : []),
        ];
        const what = {
          row: r.id,
          field: f,
          day,
          before: then?.value,
          after: now?.value,
          outcome: r.result.outcome,
        };
        expect({ ...what, places }).toEqual({
          ...what,
          places: differs ? [expect.any(String)] : [],
        });
        for (const x of back) {
          expect({ ...what, value: x.value }).toEqual({ ...what, value: now?.value });
          seen.reverted++;
          if (x.reason === "revoke_removed") seen.revoke++;
          if (x.reason === "revert_source_removed") seen.undo++;
          if (then !== undefined && (x.from_seq as number) > then.by.event) seen.later++;
        }
        if (places[0] === "now_effective") seen.effective++;
        if (places[0] === "now_overridden") seen.overridden++;
        if (places[0] === "emptied") seen.emptied++;
      }
    }
  }
}
