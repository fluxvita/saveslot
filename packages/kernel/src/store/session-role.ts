// The role a tenant's statements run as: `current_user` when the tenant was opened, noted by the
// opener and kept with the store. Restricted SQL runs only as that role (02-architecture §8
// «Application-layer storage»): a role set since, by a transaction or left on a connection, is a
// fault. Not `session_user`: a login role whose default role is another (`ALTER ROLE … SET role`,
// or `options=-c role=…`) runs every statement as that other role.

import type { ReadTx } from "./ports.ts";

const roles = new WeakMap<object, string>();

/** Notes the role `store`'s statements run as, read when the tenant was opened (none: nothing). */
export function noteSessionRole(store: object, role: string | undefined): void {
  if (role !== undefined) roles.set(store, role);
}

/** The role noted for `store`; undefined when its opener noted none. */
export function sessionRoleOf(store: object): string | undefined {
  return roles.get(store);
}

/** The role a transaction runs as now; undefined from a store that answers no rows (a stand-in). */
export async function currentRole(tx: ReadTx): Promise<string | undefined> {
  return (await tx.query<{ me: string }>("SELECT current_user AS me")).rows[0]?.me;
}
