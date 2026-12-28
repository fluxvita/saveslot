// The principals as they are now (04-contract-types §1.6 `Actor`): what reads give, and what an
// error's details give. A write's receipt names them as of its own operation instead
// (log/actors.ts); both fall back the same way for a principal they have no name for.
//
// A user's name is not in the log or the `principals` table: they fill it in, and the control plane
// keeps it (04-contract-types §1.6 "A user's name"). The service layer gives it for the length of a
// caller's use of the tenant (`withUserName`), in the async context, which a store's queue keeps
// for the callbacks of its transactions. Read here only, so that a receipt never has it.

import { AsyncLocalStorage } from "node:async_hooks";
import { type ActorAsOf as Actor, kindOfId } from "../log/index.ts";
import type { ReadTx } from "../store/ports.ts";

export { kindOfId };

/** A user principal and the name they filled in. */
export interface UserName {
  readonly id: string;
  readonly name: string;
}

const given = new AsyncLocalStorage<UserName | undefined>();

/** Runs `fn` with the name the tenant's user filled in; undefined: none, their ID is given. */
export const withUserName = <T>(user: UserName | undefined, fn: () => T): T => given.run(user, fn);

/** The principals by ID, from the `principals` table, a user's name as given (`withUserName`). */
export async function actorsNow(tx: ReadTx, ids: readonly string[]): Promise<Map<string, Actor>> {
  const out = new Map<string, Actor>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return out;
  const r = await tx.query<{ id: string; kind: string; name: string | null; state: string }>(
    "SELECT id, kind, name, state FROM principals WHERE id = ANY($1)",
    [unique] as never,
  );
  const user = given.getStore();
  for (const p of r.rows) {
    out.set(p.id, {
      kind: p.kind as Actor["kind"],
      id: p.id,
      name: p.name ?? (p.kind === "user" && p.id === user?.id ? user.name : p.id),
      ...(p.state === "revoked" || p.state === "disabled" ? { state: p.state } : {}),
    });
  }
  for (const id of unique) if (!out.has(id)) out.set(id, { kind: kindOfId(id), id, name: id });
  return out;
}
