// The indexes the kernel builds on a base table and its version table, from the compiled definition
// alone (02-architecture §8 «Storage format v1», «The kernel's indexes from the schema»;
// docs/zh-CN/process/decisions/table-indexes-format-6.md §3). Every lookup the kernel makes by a
// field's meaning (a time field, a group of duplicate keys, a `ref` field, the default order of a
// timeless table, the stretch end of a state table, a version table's record interval) has its
// index here; the user declares none.
//
// The set is part of the storage format: one definition gives one set, named by its definition, on
// both backends, when a table is built, when a switch aligns a table it keeps, and in an upgrade.
// Changing these rules raises the storage format.

import { createHash } from "node:crypto";
import type {
  CompiledBaseField,
  CompiledBaseTable,
  FieldId,
} from "@fluxvita/saveslot-contract-core";

/** One item of an index: a column or an expression, its direction and where nulls go. */
interface Item {
  readonly expr: string;
  readonly desc?: boolean;
}

/** An index's definition: its items and its condition, on one physical table. */
interface IndexDef {
  readonly table: string;
  readonly items: readonly Item[];
  readonly where?: string;
}

/**
 * The canonical form of a definition: each item's full text with its direction and the place of
 * nulls written out, then the condition. Two definitions are the same index exactly when this is
 * the same text; the name is taken from it.
 */
function canonical(d: Omit<IndexDef, "table">): string {
  const items = d.items
    .map((i) => `${i.expr} ${i.desc === true ? "DESC" : "ASC"} NULLS LAST`)
    .join(", ");
  return `(${items})${d.where === undefined ? "" : ` WHERE ${d.where}`}`;
}

/** `<table>__i_<the first 16 hexadecimal characters of the SHA-256 of the canonical form>`. */
export function indexName(table: string, body: string): string {
  return `${table}__i_${createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16)}`;
}

const col = (f: string): string => `"f_${f}"`;
const notRevoked = "NOT revoked";

/** A field's items in a group of duplicate keys (decision §3: text by its SHA-256). */
function keyItems(f: CompiledBaseField): Item[] {
  if (f.type === "text") return [{ expr: `saveslot_text_sha256(${col(f.id)})` }];
  if (f.type === "zoned_datetime") return [{ expr: col(f.id) }, { expr: `"f_${f.id}__zone"` }];
  return [{ expr: col(f.id) }];
}

function definitions(t: CompiledBaseTable): IndexDef[] {
  const name = t.physical.table;
  const ver = `${name}__ver`;
  const byId = new Map(t.fields.map((f) => [f.id, f]));
  const field = (id: FieldId): CompiledBaseField => {
    const f = byId.get(id);
    if (f === undefined) throw new Error(`index on a field the table does not have: ${id}`);
    return f;
  };
  const refs = t.fields.filter((f) => f.type === "ref");
  const defs: IndexDef[] = [];
  switch (t.time.type) {
    case "event":
      // A zoned_datetime time field orders by its instant column, `f_<field>`.
      defs.push({
        table: name,
        items: [{ expr: col(field(t.time.field).id), desc: true }, { expr: "row_id" }],
        where: notRevoked,
      });
      break;
    case "none":
      defs.push({
        table: name,
        items: [{ expr: "last_ver", desc: true }, { expr: "row_id" }],
        where: notRevoked,
      });
      break;
    case "state":
      defs.push({ table: name, items: [{ expr: "valid_to" }] });
      break;
  }
  if (t.time.type !== "state") {
    for (const group of t.duplicate_keys ?? [])
      defs.push({
        table: name,
        items: group.flatMap((id) => keyItems(field(id))),
        where: notRevoked,
      });
  }
  for (const f of refs)
    defs.push(
      t.time.type === "state"
        ? { table: name, items: [{ expr: col(f.id) }] }
        : { table: name, items: [{ expr: col(f.id) }], where: notRevoked },
    );
  defs.push(
    { table: ver, items: [{ expr: "rec_from" }] },
    { table: ver, items: [{ expr: "rec_to" }] },
  );
  return defs;
}

/**
 * The kernel's indexes on base table `t` and its version table: name → `CREATE INDEX` statement.
 * Two meanings that ask for the same definition give one index. Not in the set: the primary keys
 * and the version table's `(row_id, rec_from)`, which keep the names they had before format 6.
 */
export function indexSet(t: CompiledBaseTable): ReadonlyMap<string, string> {
  const set = new Map<string, string>();
  const bodies = new Map<string, string>();
  for (const d of definitions(t)) {
    const body = canonical(d);
    const name = indexName(d.table, body);
    const seen = bodies.get(name);
    if (seen !== undefined) {
      if (seen !== body)
        throw new Error(`two index definitions on ${d.table} have one name: ${name}`);
      continue;
    }
    bodies.set(name, body);
    set.set(name, `CREATE INDEX "${name}" ON "${d.table}" ${body};`);
  }
  return set;
}

/**
 * What aligns the indexes of a table kept across a switch with its new definition: the indexes
 * only the old set has are dropped, those only the new set has are built; those in both (the same
 * name, so the same definition) stay.
 */
export function indexAlignment(
  before: CompiledBaseTable,
  after: CompiledBaseTable,
): readonly string[] {
  const old = indexSet(before);
  const next = indexSet(after);
  return [
    ...[...old.keys()].filter((n) => !next.has(n)).map((n) => `DROP INDEX "${n}";`),
    ...[...next].filter(([n]) => !old.has(n)).map(([, s]) => s),
  ];
}
