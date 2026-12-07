// The linked tables registered in the slots a caller sees (linked-tables decision §4
// `channels.tables`: a channel's table already in a slot, whose source structure is newer than
// when it was registered, is marked): each with its slot, its name, its target and the structure
// version recorded at resolve. Not a read of any data: nothing is recorded.

import { isLinked } from "@fluxvita/saveslot-contract-core";
import { visibleSlots } from "../read/index.ts";
import type { TenantStore } from "../store/ports.ts";
import type { OpsContext } from "./context.ts";

export interface RegisteredLinkedTable {
  readonly slot: string;
  readonly table: string;
  readonly provider: string;
  readonly target: string;
  readonly structure_version: string;
}

export async function registeredLinkedTables(
  store: TenantStore,
  ctx: OpsContext,
): Promise<RegisteredLinkedTable[]> {
  return store.read(async (tx) =>
    (await visibleSlots(tx, ctx.visibility)).flatMap((s) =>
      s.compiled.tables.filter(isLinked).map((t) => ({
        slot: s.name,
        table: t.name,
        provider: t.link.provider,
        target: t.link.target,
        structure_version: t.link.structure_version,
      })),
    ),
  );
}
