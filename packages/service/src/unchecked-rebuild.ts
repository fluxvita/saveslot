import type { PassedGroup, UncheckedRebuild } from "@fluxvita/saveslot-kernel";
import type { TenantId } from "./control-plane.ts";

/**
 * The service log's line for a table a replay took without comparing it with the checksum a schema
 * change recorded (09-event-format §5.5, `tables/<table ID>`): nothing to act on, and no content.
 */
export const logUnchecked =
  (what: "import" | "log.reconcile", tenant: TenantId) =>
  (x: UncheckedRebuild): void =>
    console.error(
      `saveslot ${what}: ${tenant}: table ${x.table} not compared with the checksum of the schema change at ${x.switch}, content of it was deleted since (at ${x.cleared_by.join(", ")})`,
    );

/**
 * The service log's line for a group of a derived table a replay went past (09-event-format §5.7):
 * an earlier release's schema change had left it behind, or may have. IDs only.
 */
export const logPassed =
  (what: "import" | "log.reconcile", tenant: TenantId) =>
  (x: PassedGroup): void =>
    console.error(
      `saveslot ${what}: ${tenant}: derived table ${x.table}, partition ${x.partition}: ${x.reason === "left_behind" ? "left behind" : "perhaps left behind (content deleted since: it cannot be told)"} by the schema change at ${x.switch}, taken as empty at the deletion confirmed at ${x.seq}`,
    );
