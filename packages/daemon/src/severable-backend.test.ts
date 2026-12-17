// The registry of the stores a server has open, cut at a break of the control database
// (02-architecture §7 «Break of the control database»): every store open is severed, whoever opened it; no tenant is
// opened while broken; an opening that spans the break is severed and refused.

import type { TenantPoolOptions } from "@fluxvita/saveslot-service";
import { describe, expect, it } from "vitest";
import { SeverableBackend } from "./severable-backend.ts";

type Store = Awaited<ReturnType<TenantPoolOptions["backend"]["open"]>>;

/** A backend of fake stores that record being severed and closed; `gate` holds an opening back. */
function fake() {
  const events: string[] = [];
  let n = 0;
  let gate: Promise<void> | undefined;
  const backend: TenantPoolOptions["backend"] = {
    open: async () => {
      const id = `s${++n}`;
      if (gate !== undefined) await gate;
      events.push(`opened ${id}`);
      return {
        sever: () => events.push(`severed ${id}`),
        // Done a turn later, as a real closing is: a break may come while it closes.
        close: async () => {
          await Promise.resolve();
          events.push(`closed ${id}`);
        },
      } as unknown as Store;
    },
  };
  return {
    backend,
    events,
    hold() {
      let release!: () => void;
      gate = new Promise<void>((r) => {
        release = r;
      });
      return () => {
        gate = undefined;
        release();
      };
    },
  };
}

const REF = { kind: "postgres", cell: "main", database: "t1" } as Parameters<
  TenantPoolOptions["backend"]["open"]
>[0];

describe("SeverableBackend", () => {
  it("severs every store open at the break, and none closed before it", async () => {
    const f = fake();
    const r = new SeverableBackend(f.backend);
    const a = await r.backend.open(REF, {});
    const b = await r.backend.open(REF, {});
    await a.close();
    expect(r.open).toBe(1);
    r.severAll();
    expect(f.events).toEqual(["opened s1", "opened s2", "closed s1", "severed s2"]);
    await b.close();
    expect(r.open).toBe(0);
  });

  it("a store stays registered until its closing is done: a break while it closes severs it", async () => {
    const f = fake();
    const r = new SeverableBackend(f.backend);
    const a = await r.backend.open(REF, {});
    const closing = a.close();
    r.severAll();
    await closing;
    expect(f.events).toEqual(["opened s1", "severed s1", "closed s1"]);
  });

  it("while broken, an opening is refused as connection_lost and the backend is not asked", async () => {
    const f = fake();
    const r = new SeverableBackend(f.backend);
    r.severAll();
    await expect(r.backend.open(REF, {})).rejects.toMatchObject({ code: "connection_lost" });
    expect(f.events).toEqual([]);
    r.resume();
    await r.backend.open(REF, {});
    expect(f.events).toEqual(["opened s1"]);
  });

  it("an opening begun before the break and done after it is severed, closed and refused", async () => {
    const f = fake();
    const r = new SeverableBackend(f.backend);
    const release = f.hold();
    const opening = r.backend.open(REF, {});
    r.severAll();
    release();
    await expect(opening).rejects.toMatchObject({ code: "connection_lost" });
    expect(f.events).toEqual(["opened s1", "severed s1", "closed s1"]);
    expect(r.open).toBe(0);
  });

  it("an opening that spans a break and the reconnection after it is refused all the same", async () => {
    const f = fake();
    const r = new SeverableBackend(f.backend);
    const release = f.hold();
    const opening = r.backend.open(REF, {});
    r.severAll();
    r.resume();
    release();
    await expect(opening).rejects.toMatchObject({ code: "connection_lost" });
    expect(f.events).toEqual(["opened s1", "severed s1", "closed s1"]);
  });
});
