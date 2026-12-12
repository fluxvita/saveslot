// The shape of the kernel's own tables as the database has it, for comparing a store upgraded
// from an older format with one created at the kernel's (02-architecture §8 «The upgrade
// mechanism»: every format a version writes is the same whether a store was created at it or
// reached it by steps). Business, version and derived tables (`t_…`, `d_…`) follow each slot's
// schema and are left out; replay compares those (K12).
//
// Columns are listed in their order, dropped ones skipped: a step that drops and adds a column
// leaves the order a created store has, or this tells it.

import type { ReadTx } from "./ports.ts";

export interface KernelCatalog {
  readonly columns: readonly Record<string, unknown>[];
  readonly indexes: readonly Record<string, unknown>[];
  readonly constraints: readonly Record<string, unknown>[];
  readonly functions: readonly Record<string, unknown>[];
}

const KERNEL = `c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  AND c.relname !~ '^(t|d)_'`;

/** The kernel's tables, columns, indexes, constraints and functions in `tx`'s store. */
export async function kernelCatalog(tx: ReadTx): Promise<KernelCatalog> {
  const columns = await tx.query<Record<string, unknown>>(
    `SELECT c.relname AS table, a.attname AS column, format_type(a.atttypid, a.atttypmod) AS type,
            a.attnotnull AS not_null, co.collname AS collation, pg_get_expr(d.adbin, d.adrelid) AS default,
            a.attidentity AS identity, a.attgenerated AS generated
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       LEFT JOIN pg_collation co ON co.oid = a.attcollation AND a.attcollation <> 0
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE ${KERNEL} AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum`,
  );
  const indexes = await tx.query<Record<string, unknown>>(
    `SELECT c.relname AS table, i.relname AS index, pg_get_indexdef(x.indexrelid) AS definition
       FROM pg_index x JOIN pg_class c ON c.oid = x.indrelid JOIN pg_class i ON i.oid = x.indexrelid
      WHERE ${KERNEL}
      ORDER BY c.relname, i.relname`,
  );
  const constraints = await tx.query<Record<string, unknown>>(
    `SELECT c.relname AS table, k.conname AS name, pg_get_constraintdef(k.oid) AS definition
       FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
      WHERE ${KERNEL}
      ORDER BY c.relname, k.conname`,
  );
  const functions = await tx.query<Record<string, unknown>>(
    `SELECT p.proname AS name, pg_get_function_identity_arguments(p.oid) AS arguments,
            pg_get_function_result(p.oid) AS result, md5(p.prosrc) AS body
       FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      ORDER BY 1, 2`,
  );
  return {
    columns: columns.rows,
    indexes: indexes.rows,
    constraints: constraints.rows,
    functions: functions.rows,
  };
}
