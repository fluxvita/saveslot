import type { UncheckedRebuild } from "@fluxvita/saveslot-kernel";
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
