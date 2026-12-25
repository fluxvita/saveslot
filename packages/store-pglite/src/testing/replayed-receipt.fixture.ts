// The rule of a replayed receipt (04-contract §14 «A replay after a deletion»), as a comparison with
// the first one: each part is the same, or is absent and `omitted` names what is left out.

import { expect } from "vitest";

// biome-ignore lint/suspicious/noExplicitAny: receipts read loosely in a test
type Any = any;

const isObject = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x);

/** Where `again` differs from `first` other than by leaving something out, and what it leaves out. */
export function differences(
  first: unknown,
  again: unknown,
  at = "",
): { readonly wrong: string[]; readonly absent: string[] } {
  const wrong: string[] = [];
  const absent: string[] = [];
  const into = (x: { wrong: string[]; absent: string[] }) => {
    wrong.push(...x.wrong);
    absent.push(...x.absent);
  };
  if (Array.isArray(first) && Array.isArray(again)) {
    // A field's parts: one left out whole leaves the others in order.
    if (again.length < first.length && /\/fields\/[^/]+$/.test(at)) {
      let j = 0;
      for (const [i, x] of first.entries()) {
        const d = j < again.length ? differences(x, again[j], `${at}/${i}`) : undefined;
        if (d !== undefined && d.wrong.length === 0) {
          into(d);
          j++;
        } else absent.push(`${at}/${i}`);
      }
      if (j < again.length) wrong.push(at);
    } else if (again.length !== first.length) wrong.push(at);
    else for (const [i, x] of first.entries()) into(differences(x, again[i], `${at}/${i}`));
  } else if (isObject(first) && isObject(again)) {
    for (const k of Object.keys(first))
      if (!Object.hasOwn(again, k)) absent.push(`${at}/${k}`);
      else into(differences(first[k], again[k], `${at}/${k}`));
    for (const k of Object.keys(again)) if (!Object.hasOwn(first, k)) wrong.push(`${at}/${k}`);
  } else if (!Object.is(first, again)) wrong.push(at);
  return { wrong, absent };
}

/** The parts of a receipt the rule is about: not the items' state now, nor what is never replayed. */
const judged = (r: Any) => ({
  status: r.status,
  sv: r.sv,
  seq: r.seq,
  ops: (r.ops as Any[]).map(({ existing_keys: _e, similar_keys: _s, ...op }) => op),
  pending: (r.pending as Any[]).map(({ item_ver: _v, state: _t, decision: _d, ...p }) => p),
  superseded: r.superseded,
});

/** Fails unless `again` is `first` with parts left out, and says so when any is. Those left out. */
export function expectSameOrLeftOut(first: Any, again: Any): string[] {
  const { wrong, absent } = differences(judged(first), judged(again));
  expect(wrong, "parts that differ from the first receipt").toEqual([]);
  if (absent.length > 0)
    expect(again.omitted ?? [], `left out: ${absent.join(", ")}`).toContain("deleted_content");
  return absent;
}
