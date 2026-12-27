// Approving an operation waiting for confirmation (13-web-viewer/08-reverification «Pending
// operations»), where the tenant the request reaches is not the one the operation is of. Over HTTP a
// user reaches only their own; the rest is in packages/daemon/src/confirmations.test.ts.

import { LocalPendingOperations, type ServedTenant } from "@fluxvita/saveslot-service";
import { expect, it } from "vitest";
import { approve } from "./confirmations.ts";

const USER = `u_${"7".repeat(26)}` as const;
const OWN = `tn_${"6".repeat(26)}` as const;
const OTHER = `tn_${"5".repeat(26)}` as const;

it("approved through another tenant: refused, nothing runs, and it still waits", async () => {
  const pending = new LocalPendingOperations({
    now: () => "2026-12-26T00:00:00.000Z",
    live: () => true,
  });
  const { id } = await pending.begin({
    user: USER,
    tenant: OWN,
    asker: { from: "viewer", session: "s1" },
    kind: "export",
    params: { v: 1 },
  });
  const ran: string[] = [];
  const through = (tenant: typeof OWN) =>
    approve(
      {
        pending,
        warn: () => {},
        user: USER,
        tenant,
        use: (fn) => fn({ tenant } as ServedTenant),
      },
      id,
      async (_, t) => {
        ran.push(t.tenant);
      },
    );
  await expect(through(OTHER)).rejects.toMatchObject({ code: "not_found" });
  expect(ran).toEqual([]);
  expect((await pending.get(USER, id))?.status).toBe("waiting");
  await through(OWN);
  expect(ran).toEqual([OWN]);
  expect((await pending.get(USER, id))?.status).toBe("executed");
});
