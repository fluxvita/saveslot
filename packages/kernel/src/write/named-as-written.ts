// The definition a write's receipt names things by (04-contract §2 «Names are resolved by version»): the definition
// in effect, under the names of the request's version.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";

/**
 * The slot by IDs for everything after the names are resolved (judging, the rows, the log, the
 * receipt): every table and field of the current version, those `then` has under their names then,
 * those added since under their names now; a table dropped since kept as `then` has it. Names
 * only: the definitions are the current ones. Not decided yet: a name used again after a rename
 * gives a receipt two of it. A table renamed a→b and a new table named a after it can be switched
 * to now: two tables `a` here (judging goes by IDs, so only the receipt's names are affected). A
 * field renamed a→b and a new field named a: when adding a field can be switched to.
 */
export function namedAsWritten(current: CompiledSchema, then: CompiledSchema): CompiledSchema {
  const tables = current.tables.map((now) => {
    const t = then.tables.find((x) => x.id === now.id);
    if (t === undefined) return now;
    if (now.kind !== "base" || t.kind !== "base") return { ...now, name: t.name };
    return {
      ...now,
      name: t.name,
      fields: now.fields.map((f) => {
        const was = t.fields.find((g) => g.id === f.id);
        return was === undefined ? f : { ...f, name: was.name };
      }),
    };
  });
  const dropped = then.tables.filter((t) => !current.tables.some((x) => x.id === t.id));
  return { ...current, tables: [...tables, ...dropped] };
}
