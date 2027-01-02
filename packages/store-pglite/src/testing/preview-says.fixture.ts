// Every value a deletion changes has its place in the preview (03-deletion «What the preview and the
// receipt must state»): field by field and day by day, what a reader sees before and after the
// deletion, compared with the lists. A day whose value differs is in exactly one of: the value of
// another write in effect before (`reverted_to`), one that takes effect now (`now_effective`), one
// a choice covers (`now_overridden`), the entity left without a value (`gaps_opened`), the field
// left empty (`after`); and a day listed is a day that differs. A row deleted whole says it all.
// And where a value is no longer read that the deletion does not take away, it is named, with its
// write (`now_shorter`), or a choice covers it (`now_overridden`); the days named are those alone.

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
  shorter: number;
  /** Of `shorter`, by reason. */
  why: Record<string, number>;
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
  shorter: 0,
  why: {},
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
        f.kind === "now_effective" ? [k] : [],
      ),
    );
    // The write that said a value: an undo or a resolution gives it back (`carried`).
    const items = r.result.replay.state.items as readonly Any[];
    const saidNow = (by: Any): boolean => {
      if (newly.has(`${by.event}/${by.target}`)) return true;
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
    // The write that said a value, or the constant it is; undefined where a deleted one is on the way.
    const was0 = r.result.before.items as readonly Any[];
    const standing = (by: Any): string | undefined => {
      if (plan.deleted.has(`${by.event}/${by.target}`)) return undefined;
      const x = was0.find((i) => i.event === by.event && i.target === by.target && i.k === by.k);
      const from = x?.carried?.[0];
      if (from !== undefined) return standing(from);
      const constant = x?.schemaConst ?? x?.constSource;
      return constant !== undefined ? `sv ${constant.sv}` : `${by.event}`;
    };
    /** The event of the write that said a value first, whether or not it is deleted. */
    const first = (by: Any): number => {
      const x = was0.find((i) => i.event === by.event && i.target === by.target && i.k === by.k);
      const from = x?.carried?.[0];
      return from !== undefined ? first(from) : by.event;
    };
    const gap = (v: Any, day: string | null) => v.gaps.some((g: Span) => covers(g, day));
    // What a reason says is so there, told from the state after on the smallest stretch of the day.
    const after = r.result.replay.state;
    const pieces = (r.isState ? after.pieces() : []) as readonly Span[];
    const holds = (reason: string, f: string, day: string | null, value: Any): boolean => {
      const piece = pieces.find((x) => covers(x, day)) as Any;
      const state = after.fieldState(f, piece, { upTo: Number.MAX_SAFE_INTEGER });
      const kept = state.kind === "value" && JSON.stringify(state.value) === JSON.stringify(value);
      if (reason === "no_required_value") return kept && gap(is, day);
      if (reason === "covered") return state.kind === "value" && !kept;
      if (reason === "revoked") return state.kind === "hole";
      if (reason === "undone") return state.kind === "none";
      return !kept;
    };
    for (const e of r.shorter as readonly Any[])
      expect({ row: r.id, lost: e.lost.length > 0 }).toEqual({ row: r.id, lost: true });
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
        const giver = then === undefined ? undefined : standing(then.by);
        // Where the one that gave it goes, the writes left that said the same after it.
        const whose =
          then === undefined
            ? []
            : giver !== undefined
              ? [giver]
              : was0
                  .filter(
                    (i) =>
                      i.status === "corroborated" &&
                      i.target === f &&
                      i.event > first(then.by) &&
                      JSON.stringify(i.content.value) === JSON.stringify(then.value) &&
                      i.valid.some((g: Span) => covers(g, day)) &&
                      !r.result.before
                        .registeredSet(i, Number.POSITIVE_INFINITY)
                        .some((g: Span) => covers(g, day)) &&
                      !plan.deleted.has(`${i.event}/${i.target}`),
                  )
                  .map((i) => `${i.event}`);
        const lost = (r.shorter as readonly Any[]).filter(
          (e) => e.fields.has(f) && e.lost.some((l: Any) => covers(l.valid, day)),
        );
        const byWriter = (a: { by: string }, b: { by: string }) => a.by.localeCompare(b.by);
        const reads = (v: readonly Span[]) => v.some((g) => covers(g, day));
        expect({
          row: r.id,
          field: f,
          day,
          lost: lost
            .map((e) => ({
              by: "sv" in e.from ? `sv ${e.from.sv}` : `${e.from.seq}`,
              value: e.fields.get(f),
              before: reads(e.before),
              after: reads(e.after),
            }))
            .sort(byWriter),
        }).toEqual({
          row: r.id,
          field: f,
          day,
          lost:
            r.isState && differs && !over
              ? whose
                  .map((by) => ({ by, value: then?.value, before: true, after: false }))
                  .sort(byWriter)
              : [],
        });
        seen.shorter += lost.length;
        for (const e of lost)
          for (const l of e.lost as readonly Any[])
            if (covers(l.valid, day)) {
              seen.why[l.reason] = (seen.why[l.reason] ?? 0) + 1;
              const said = { row: r.id, field: f, day, reason: l.reason };
              expect({ ...said, so: holds(l.reason, f, day, then?.value) }).toEqual({
                ...said,
                so: true,
              });
            }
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
