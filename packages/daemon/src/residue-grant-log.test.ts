// The service log's lines about the residue clean-up's grants name where to grant pg_switch_wal():
// the cell's maintenance database, where the clean-up runs it (02-architecture §9).

import { describe, expect, it } from "vitest";
import { grantWhere, withGrant } from "./run-server.ts";

const config = {
  cell: {
    host: "db.example",
    port: 5432,
    user: "saveslot",
    password: "x",
    maintenanceDatabase: "postgres",
  },
} as never;

const logged = (event: string, fields: Record<string, string>) => {
  const out: [string, Readonly<Record<string, string>>][] = [];
  grantWhere((e, f) => out.push([e, f]), config)(event, fields);
  return out;
};

describe("where to grant pg_switch_wal", () => {
  it("residue_cleanup_not_done with it missing: the statement and the maintenance database", () => {
    expect(
      logged("residue_cleanup_not_done", {
        tenant: "tn_1",
        why: "purge_permission",
        step: "grants",
        missing: "pg_checkpoint,pg_switch_wal",
      }),
    ).toEqual([
      [
        "residue_cleanup_not_done",
        {
          tenant: "tn_1",
          why: "purge_permission",
          step: "grants",
          missing: "pg_checkpoint,pg_switch_wal",
          grant: 'GRANT EXECUTE ON FUNCTION pg_switch_wal() TO "saveslot"',
          in: "postgres",
        },
      ],
    ]);
  });

  it("nothing rewritten until the operator lets it: the setting that does; a checkpoint awaited: as it is", () => {
    const fields = (why: string) => ({ tenant: "tn_1", why, rewrite_mb: "97", limit_mb: "64" });
    const set = "SAVESLOT_RESIDUE_REWRITE_LIMIT_MB=97";
    const of = (why: string) => logged("residue_cleanup_not_done", fields(why))[0]?.[1];
    expect(of("rewrite_too_large")).toEqual({ ...fields("rewrite_too_large"), set });
    expect(of("checkpoint_unreadable")).toEqual({
      ...fields("checkpoint_unreadable"),
      set,
      until: "restart",
    });
    expect(of("checkpoint_awaited")).toEqual(fields("checkpoint_awaited"));
  });

  it("the check at start's fields the same way; another grant missing, or another event: as it is", () => {
    expect(withGrant({ missing: "pg_switch_wal,wal_recycle" }, config)).toEqual({
      missing: "pg_switch_wal,wal_recycle",
      grant: 'GRANT EXECUTE ON FUNCTION pg_switch_wal() TO "saveslot"',
      in: "postgres",
    });
    const fields = { tenant: "tn_1", why: "purge_permission", missing: "pg_maintain" };
    expect(logged("residue_cleanup_not_done", fields)).toEqual([
      ["residue_cleanup_not_done", fields],
    ]);
    const other = { tenant: "tn_1", missing: "pg_switch_wal" };
    expect(logged("tenant_closed", other)).toEqual([["tenant_closed", other]]);
  });
});
