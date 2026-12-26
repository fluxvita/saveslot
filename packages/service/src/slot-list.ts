// The slots a credential can see, by name and table count only: for the MCP server's `instructions`
// (docs/zh-CN/spec/05-surfaces.md §9 «Slot list») and for checking the `slot` argument of the
// `pending` prompt (§10.1 rule 2). Neither is a read of the contract: 05 §9 item 7 says generating
// `instructions` "is not a read operation of the contract, keeps no read record", and §10.1 rule 1
// says `prompts/get` records no read either. So this reads the store directly, outside any
// operation, and gives back nothing but names, counts, and whether the user created the slot: no
// table names, descriptions, fields, rows or versions. Apart from it, `slotTableNames` gives the
// names of one slot's tables, for the text of a write tool given a slot and no table (05 §2 «Forms
// written without the schema in view»): looked up, not read, as the list is.

import {
  slotCreators,
  type TenantStore,
  type Visibility,
  visibleSlots,
} from "@fluxvita/saveslot-kernel";

/** A slot the credential can see: its name, and how many of its tables it can see. */
export interface ListedSlot {
  readonly name: string;
  /** Base and derived tables both, those visible to the credential only (05 §9 «Slot list» 1). */
  readonly tables: number;
  /**
   * Created by the user's session. A slot a connection instance created has a name an agent chose,
   * which may have been put to it (05 §9 «Slot list» 2): `instructions` gives it inside the
   * boundary.
   */
  readonly byUser: boolean;
}

/** The slots `visibility` can see, by name (ascending), with their visible table counts. */
export async function slotList(
  tenant: { readonly store: TenantStore },
  visibility: Visibility,
): Promise<ListedSlot[]> {
  const [slots, creators] = await tenant.store.read(async (tx) => {
    const visible = await visibleSlots(tx, visibility);
    return [
      visible,
      await slotCreators(
        tx,
        visible.map((s) => s.slot),
      ),
    ] as const;
  });
  return slots
    .map((s) => ({
      name: s.name,
      tables: s.tables.length,
      byUser: creators.get(s.slot) === "user",
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The tables `visibility` can see in the slot named `name` (ASCII letters folded, as the kernel
 * compares names), each as `slot.table` with the slot's own name, by name (ascending); none when it
 * sees no slot of that name.
 */
export async function slotTableNames(
  tenant: { readonly store: TenantStore },
  visibility: Visibility,
  name: string,
): Promise<string[] | undefined> {
  const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const slots = await tenant.store.read((tx) => visibleSlots(tx, visibility));
  const slot = slots.find((s) => fold(s.name) === fold(name));
  return slot?.tables
    .map((t) => `${slot.name}.${t.name}`)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
