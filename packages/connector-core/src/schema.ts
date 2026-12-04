// connector-core's tables, all in one PostgreSQL schema the host names, so they sit beside the
// host's own without clashing. Created by `migrate`, which can be run at every start.

import type { CoreDatabase } from "./database.ts";

/** A schema name: lower-case letters, digits and underscores, starting with a letter. */
export const SCHEMA_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/** The layout version this build creates and reads. */
const VERSION = 3;

/** SQLSTATEs of creating what is already there: a schema, a table, an index or sequence, a type. */
const ALREADY_THERE = new Set(["23505", "42P06", "42P07", "42710"]);

/** Creates the tables when they are not there yet. */
export async function migrate(db: CoreDatabase, schema: string): Promise<void> {
  // Once more when another process made the tables meanwhile: see `migrateOnce`.
  for (let attempt = 1; ; attempt++) {
    try {
      await migrateOnce(db, schema);
      return;
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      if (attempt >= 3 || typeof code !== "string" || !ALREADY_THERE.has(code)) throw err;
    }
  }
}

async function migrateOnce(db: CoreDatabase, schema: string): Promise<void> {
  const s = schema;
  await db.transaction(async (tx) => {
    // One migration at a time per schema: two processes starting together on an empty one would
    // otherwise both read no version and both create the tables, and the second would fail. A
    // process that waited here may still not see what the one before it created (an advisory lock
    // does not make PostgreSQL read the catalog again, and a connection that looked for the schema
    // before remembers it was not there): its `create … if not exists` then fails as a duplicate,
    // and `migrate` runs it again in a new transaction, which sees it.
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `connector-core:${s}`,
    ]);
    await tx.query(`create schema if not exists ${s}`);
    await tx.query(`create table if not exists ${s}.meta (version integer not null)`);
    const { rows } = await tx.query<{ version: number }>(`select version from ${s}.meta`);
    const current = rows[0]?.version ?? 0;
    if (current > VERSION) {
      throw new Error(
        `connector-core: the schema ${s} was made by a newer version (${current}); this build knows ${VERSION}`,
      );
    }
    if (current === VERSION) return;
    if (current < 1) await version1(tx, s);
    if (current < 2) await version2(tx, s);
    if (current < 3) await version3(tx, s);
    await tx.query(`delete from ${s}.meta`);
    await tx.query(`insert into ${s}.meta (version) values ($1)`, [VERSION]);
  });
}

type Tx = Parameters<Parameters<CoreDatabase["transaction"]>[0]>[0];

/** The first layout. */
async function version1(tx: Tx, s: string): Promise<void> {
  // An account's source: one per account and kind of source (a phone's health store, a
  // mailbox), whichever devices or connections report into it.
  await tx.query(`create table ${s}.source_accounts (
      id text primary key,
      account text not null,
      source text not null,
      created_at timestamptz not null,
      unique (account, source)
    )`);
  // A connector's authorization to report into a source account: one per device installation
  // or vendor authorization. Only a digest of its token is kept.
  await tx.query(`create table ${s}.connections (
      id text primary key,
      source_account_id text not null references ${s}.source_accounts(id) on delete cascade,
      installation text not null,
      label text not null,
      token_digest text not null unique,
      status text not null check (status in ('connected', 'disconnected')),
      created_at timestamptz not null,
      last_report_at timestamptz,
      unique (source_account_id, installation)
    )`);
  // What a connector declared with `addSlot`: its records' layout, not a slot of the service.
  await tx.query(`create table ${s}.layouts (
      source_account_id text not null references ${s}.source_accounts(id) on delete cascade,
      slot text not null,
      timezone text not null,
      created_at timestamptz not null,
      primary key (source_account_id, slot)
    )`);
  // A slot name is one layout whatever its case: it is looked up that way.
  await tx.query(
    `create unique index layouts_by_name on ${s}.layouts (source_account_id, lower(slot))`,
  );
  await tx.query(`create table ${s}.layout_tables (
      source_account_id text not null,
      slot text not null,
      name text not null,
      definition jsonb not null,
      primary key (source_account_id, slot, name),
      foreign key (source_account_id, slot) references ${s}.layouts on delete cascade
    )`);
  // Records as the source has them, sealed. `seq` moves on with every change, deletions
  // included, so a subscription can go on from the last one it synced.
  await tx.query(`create sequence ${s}.record_seq`);
  await tx.query(`create table ${s}.records (
      source_account_id text not null,
      slot text not null,
      table_name text not null,
      record_key text not null,
      data text not null,
      digest text not null,
      deleted boolean not null default false,
      seq bigint not null,
      updated_at timestamptz not null,
      primary key (source_account_id, slot, table_name, record_key),
      foreign key (source_account_id, slot) references ${s}.layouts on delete cascade
    )`);
  await tx.query(`create index records_by_seq on ${s}.records (source_account_id, seq)`);
  // A write sent again under its idempotency key gets its first receipt.
  await tx.query(`create table ${s}.idempotency (
      connection_id text not null references ${s}.connections(id) on delete cascade,
      key text not null,
      request_digest text not null,
      response jsonb not null,
      created_at timestamptz not null,
      primary key (connection_id, key)
    )`);
  // A slot of the service taking part of a source account: which table and fields, into which
  // of its tables, with a connection of its own (sealed), and how far it has synced.
  await tx.query(`create table ${s}.subscriptions (
      id text primary key,
      account text not null,
      source_account_id text not null references ${s}.source_accounts(id) on delete cascade,
      source_slot text not null,
      source_table text not null,
      fields jsonb not null,
      target_slot text not null,
      target_table text not null,
      kernel_connection text,
      kernel_token text not null,
      position bigint not null default 0,
      last_sync_at timestamptz,
      last_error text,
      created_at timestamptz not null
    )`);
  // Each synced record's row in the target slot, and the version the last sync wrote: a record
  // deleted at the source is revoked at that version.
  await tx.query(`create table ${s}.row_map (
      subscription_id text not null references ${s}.subscriptions(id) on delete cascade,
      record_key text not null,
      row_id text not null,
      ver text not null,
      primary key (subscription_id, record_key)
    )`);
}

/** Records a slot refused, set aside; and no data kept for what the source deleted. */
async function version2(tx: Tx, s: string): Promise<void> {
  // A record of a subscription's source the service refused: the position went past it, and it is
  // sent again when the source changes it.
  await tx.query(`create table ${s}.skipped (
    subscription_id text not null references ${s}.subscriptions(id) on delete cascade,
    record_key text not null,
    seq bigint not null,
    code text not null,
    message text not null,
    at timestamptz not null,
    primary key (subscription_id, record_key)
  )`);
  // Deleted at the source before this version: their data is dropped as a revoke now drops it.
  await tx.query(`update ${s}.records set data = '', digest = '' where deleted`);
}

/**
 * A source table's records in the order `records()` pages them, the key's bytes ("C"), read from
 * the primary key: under another collation (a database in en_US.UTF-8) the key's own order did not
 * match the query's, so every page read and sorted all of the table. Changing the column's
 * collation rebuilds the primary key in it.
 */
async function version3(tx: Tx, s: string): Promise<void> {
  await tx.query(`alter table ${s}.records alter column record_key type text collate "C"`);
}
