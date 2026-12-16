// Who a tool's result is written for (handler.ts `renderForOf`): the local service only says an
// Artifact's place to open it is `saveslot open` (13-web-viewer/01-origins §2); a server never
// does, with a viewer or without. Fictional IDs.

import type { Principal, ServedTenant } from "@fluxvita/saveslot-service";
import { describe, expect, it } from "vitest";
import { renderForOf } from "./handler.ts";

const principal = {
  kind: "connection",
  actor: `ci_${"1".repeat(16)}`,
  scopes: ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.artifact"],
  visibility: { kind: "all" },
} as unknown as Principal;

describe("renderForOf: local mode from the tenant served", () => {
  it("a tenant the local service serves: local", () => {
    expect(renderForOf(principal, { local: true } as unknown as ServedTenant).local).toBe(true);
  });

  it("a tenant a server serves: not local, so no saveslot open", () => {
    expect(renderForOf(principal, {} as unknown as ServedTenant).local).toBe(false);
  });

  it("the credential's tools, as before", () => {
    const r = renderForOf(principal, {} as unknown as ServedTenant);
    expect(r).toMatchObject({ scoped: false, schema: true, artifact: true, delete: false });
  });
});
