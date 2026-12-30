// A candidate that repeats the value its writer had seen names, when written, also the write that
// changed the value since; given again by a cancellation it names its own only (09-event-format
// «item.refreshed» `entries_restored`: worked out on the state after). The deletion of the write
// left out then still finds what is that write's, and nothing of it is left: the same item and the
// same entries as without the cancellation before (03-deletion «Cancelling a deletion and the grace
// period»). Fictional data.

import { pending } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import * as F from "./testing/carried-value.fixture.ts";

F.useStores();

const entries = async (): Promise<unknown> => {
  const found = await F.store().read((tx) =>
    tx.query<{ id: string }>(
      "SELECT id FROM pending_items WHERE state = 'open' AND type <> 'deletion' ORDER BY id",
    ),
  );
  const out = [];
  for (const { id } of found.rows) {
    const x: F.Any = await pending(F.store(), F.ctx(), { id } as never);
    out.push({
      values: x.candidates.map((c: F.Any) => c.set ?? c.items ?? c),
      previous: x.previous,
      current: x.current,
    });
  }
  return JSON.parse(
    JSON.stringify(out, (k, v) =>
      /^(id|ver|seq|at|item_ver|op|source.*)$/.test(k) ? undefined : v,
    ),
  );
};

describe.each(F.KINDS)("%s table", (kind) => {
  it.each([{ later: false }, { later: true }])(
    "the write a candidate no longer names is deleted: later one changing the value too: $later",
    async ({ later }) => {
      const after = async (first: boolean) => {
        await F.restart();
        const r = await F.row(kind);
        await r.set("quince");
        const seen = r.ver();
        await r.set("medlar");
        const changed = F.requests();
        if (later) await r.set("sorrel");
        await r.set("quince", { ver: seen, acknowledge: [], evidence_by_field: { word: [0] } });
        const repeats = F.requests();
        if (first) await F.cancel(await F.remove(repeats));
        const id = await F.remove(changed);
        const pendingNow = await entries();
        await F.carryOut(id);
        expect(await entries()).toEqual(pendingNow);
        expect(await F.readsGiving(r.on, "medlar")).toEqual([]);
        await F.replaysTheSame();
        return pendingNow;
      };
      const plain = await after(false);
      expect(plain).toHaveLength(later ? 1 : 0);
      expect(await after(true)).toEqual(plain);
    },
  );

  // Nor does it name the revoke of the row it was written after.
  it("the revoke a candidate no longer names is deleted", async () => {
    const after = async (first: boolean) => {
      await F.restart();
      const r = await F.row(kind);
      await r.set("quince");
      const seen = r.ver();
      await r.step({ intent: "revoke", ...r.span, acknowledge: ["overwrite"] });
      const revoked = F.requests();
      await r.set("quince", { ver: seen, acknowledge: [], evidence_by_field: { word: [0] } });
      const repeats = F.requests();
      const written = await entries();
      if (first) await F.cancel(await F.remove(repeats));
      expect(await entries()).toEqual(written);
      const id = await F.remove(revoked);
      const pendingNow = await entries();
      await F.carryOut(id);
      expect(await entries()).toEqual(pendingNow);
      await F.replaysTheSame();
      return { written, pendingNow };
    };
    const plain = await after(false);
    expect(plain.written).toHaveLength(1);
    expect(await after(true)).toEqual(plain);
  });
});
