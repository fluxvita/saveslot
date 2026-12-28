// Who may be the `actor` of an event (09-event-format §5.3 «The actor was registered»): appending an
// operation takes only a principal the log registered; a log that already holds others is applied
// as it is, and an import and `log.reconcile`, which go through all of it, say which they are.

import {
  isId,
  type PrincipalId,
  type PrincipalKind,
  principalKind,
} from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { LogAppendError } from "./build.ts";

/** A principal that wrote events and is still not registered at the end of the log. */
export interface UnregisteredActor {
  readonly principal: string;
  /** The events it is the `actor` of. */
  readonly events: number;
}

/** 04-contract-types §8 `ImportResult`, §8.4 `LogReconcileResult`: both absent when there are none. */
export interface UnregisteredActors {
  /** By number of events, the most first; at most 100. */
  readonly unregistered_actors?: UnregisteredActor[];
  readonly unregistered_actors_total?: number;
}

const SHOWN = 100;

/** The kind an ID's form says (09 §1.5), for a principal with no registration to say it. */
export const kindOfId = (id: string): PrincipalKind => principalKind(id) ?? "user";

/** The refusal of an operation whose `actor` was never registered. */
export function unregistered(actor: PrincipalId): LogAppendError {
  return new LogAppendError(
    isId("member", actor)
      ? `the actor ${actor} is not registered in this tenant: a registered user registers the member first (registerMember)`
      : isId("connection", actor)
        ? `the actor ${actor} is not registered in this tenant: a registered user registers it first (issueConnection with this id)`
        : `the actor ${actor} is not registered in this tenant: write as its registered user, or as a connection that user issued (issueConnection)`,
  );
}

/** Counts the events of each `actor` as a replay goes through them. */
export function tallyActors(into: Map<string, number>, actors: Iterable<unknown>): void {
  for (const a of actors) if (typeof a === "string") into.set(a, (into.get(a) ?? 0) + 1);
}

/** Those of `tally` that `principals`, as `tx` reads it, does not have. */
export async function unregisteredOf(
  tx: ReadTx,
  tally: ReadonlyMap<string, number>,
): Promise<UnregisteredActors> {
  const ids = [...tally.keys()].filter((x) => x !== "system");
  if (ids.length === 0) return {};
  const r = await tx.query<{ id: string }>("SELECT id FROM principals WHERE id = ANY($1)", [
    ids,
  ] as never);
  const known = new Set(r.rows.map((x) => x.id));
  const all = ids
    .filter((x) => !known.has(x))
    .map((principal) => ({ principal, events: tally.get(principal) as number }))
    .sort((a, b) => b.events - a.events || (a.principal < b.principal ? -1 : 1));
  return all.length === 0
    ? {}
    : { unregistered_actors: all.slice(0, SHOWN), unregistered_actors_total: all.length };
}
