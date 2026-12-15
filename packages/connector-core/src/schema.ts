// connector-core's tables, all in one PostgreSQL schema the host names, so they sit beside the
// host's own without clashing. Created by `migrate`, which can be run at every start.

import type { CoreDatabase } from "./database.ts";
import { eventTime, toTimestamp } from "./event-time.ts";
import { layoutDigest, recordContext, storable, type TableDocument } from "./model.ts";
import type { Sealer } from "./seal.ts";

/** A schema name: lower-case letters, digits and underscores, starting with a letter. */
export const SCHEMA_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/** The layout version this build creates and reads. */
const VERSION = 8;

/** SQLSTATEs of creating what is already there: a schema, a table, an index or sequence, a type. */
const ALREADY_THERE = new Set(["23505", "42P06", "42P07", "42710"]);

/**
 * Creates the tables when they are not there yet, and brings tables an earlier build made up to
 * this one. `sealer` opens what an earlier layout kept sealed and no longer is (records, version 4).
 * A migration runs in one transaction with the version it moves to: it is done whole or not at all,
 * and a failed one is run again from where the tables were.
 */
export async function migrate(db: CoreDatabase, schema: string, sealer: Sealer): Promise<void> {
  // Once more when another process made the tables meanwhile: see `migrateOnce`.
  for (let attempt = 1; ; attempt++) {
    try {
      await migrateOnce(db, schema, sealer);
      return;
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      if (attempt >= 3 || typeof code !== "string" || !ALREADY_THERE.has(code)) throw err;
    }
  }
}

async function migrateOnce(db: CoreDatabase, schema: string, sealer: Sealer): Promise<void> {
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
    if (current < 4) await version4(tx, s, sealer);
    if (current < 5) await version5(tx, s);
    if (current < 6) await version6(tx, s);
    if (current < 7) await version7(tx, s);
    if (current < 8) await version8(tx, s);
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
  // Records as the source has them, sealed (until version 4 kept them in the clear). `seq` moves on with every change, deletions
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

/** Records read in one statement while version 4 opens them, and written back in one. */
const OPEN_BATCH = 500;

/**
 * Records in the clear, and their event time. The key is used only when there are records to open:
 * a schema with none (new, or never written to, or whose records were all deleted at the source)
 * moves on with any key.
 *
 * A record's data was sealed with the host's key; it is now JSON the database keeps as it is, so a
 * table's records can be read by their values and their event time without opening each one
 * (encryption at rest is the database's own). Tokens stay sealed. Each record kept is opened with
 * the key it was sealed with, and its event time worked out from its table's time field
 * (event-time.ts); a record the key does not open stops the migration, and its transaction leaves
 * every record as it was.
 *
 * A batch is opened whole before any of it is written, and written in one statement: a statement
 * a record made the migration's time the number of records times the database's round trip, which
 * on a database across the network outgrew a deploy's limits. What it writes is the same.
 */
async function version4(tx: Tx, s: string, sealer: Sealer): Promise<void> {
  await tx.query(
    `alter table ${s}.records add column plain jsonb, add column event_at timestamptz`,
  );
  const { rows: declared } = await tx.query<{
    source_account_id: string;
    slot: string;
    timezone: string;
    definition: TableDocument;
  }>(
    `select t.source_account_id, t.slot, l.timezone, t.definition
     from ${s}.layout_tables t join ${s}.layouts l using (source_account_id, slot)`,
  );
  const tables = new Map(
    declared.map((t) => [`${t.source_account_id}\n${t.slot}\n${t.definition.name}`, t]),
  );
  let after: readonly string[] | undefined;
  for (;;) {
    const { rows } = await tx.query<{
      source_account_id: string;
      slot: string;
      table_name: string;
      record_key: string;
      data: string;
      seq: string;
    }>(
      `select source_account_id, slot, table_name, record_key, data, seq::text as seq from ${s}.records
       where not deleted
         ${after === undefined ? "" : "and (source_account_id, slot, table_name, record_key) > ($2, $3, $4, $5)"}
       order by source_account_id, slot, table_name, record_key limit $1`,
      [OPEN_BATCH, ...(after ?? [])],
    );
    const batch = {
      accounts: [] as string[],
      slots: [] as string[],
      tables: [] as string[],
      keys: [] as string[],
      data: [] as string[],
      at: [] as (number | null)[],
    };
    for (const r of rows) {
      // Named by its table and sequence number, which the host can look up: not by its source key
      // or its source account, which can say who it is about, and errors reach logs.
      const where = `of the table ${r.slot}.${r.table_name} with seq ${r.seq}`;
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(
          sealer.open(
            r.data,
            recordContext(r.source_account_id, r.slot, r.table_name, r.record_key),
          ),
        ) as Record<string, unknown>;
      } catch (err) {
        throw new Error(
          `connector-core: moving records out of their seal (layout version 4) needs the key they were written with, and the key given does not open the record ${where}; run the migration with that key (the \`key\` the host gave connector-core when it wrote them). Nothing was migrated.`,
          { cause: err },
        );
      }
      // Checked when it was written, except in the fields of a type this build does not know.
      if (!storable(data)) {
        throw new Error(
          `connector-core: the record ${where} has text the database cannot keep as JSON (a NUL or a lone surrogate); nothing was migrated`,
        );
      }
      const table = tables.get(`${r.source_account_id}\n${r.slot}\n${r.table_name}`);
      const at = table ? eventTime(table.definition, table.timezone, data) : null;
      batch.accounts.push(r.source_account_id);
      batch.slots.push(r.slot);
      batch.tables.push(r.table_name);
      batch.keys.push(r.record_key);
      batch.data.push(JSON.stringify(data));
      batch.at.push(at);
    }
    if (rows.length > 0) {
      await tx.query(
        `update ${s}.records r set plain = u.data::jsonb, event_at = ${toTimestamp("u.at")}
         from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::double precision[])
           as u(source_account_id, slot, table_name, record_key, data, at)
         where r.source_account_id = u.source_account_id and r.slot = u.slot
           and r.table_name = u.table_name and r.record_key = u.record_key`,
        [batch.accounts, batch.slots, batch.tables, batch.keys, batch.data, batch.at],
      );
    }
    const last = rows.at(-1);
    if (rows.length < OPEN_BATCH || !last) break;
    after = [last.source_account_id, last.slot, last.table_name, last.record_key];
  }
  await tx.query(`alter table ${s}.records drop column data`);
  await tx.query(`alter table ${s}.records rename column plain to data`);
  // A table's records by event time, the key's order among equal times: what `records()` pages
  // when given a range. Records with no event time are never read that way.
  await tx.query(
    `create index records_by_event_at on ${s}.records (source_account_id, slot, table_name, event_at, record_key)
     where event_at is not null`,
  );
}

/**
 * Linked tables the person removed from a slot (linked.ts, `revoked`): for a while a connection
 * adding the same table to that slot again is refused. Kept in the database, not in the process,
 * so that it holds across restarts and for every process of the host. A row names the table as
 * its layout has it, and the slot of the service it was removed from; it goes with its source
 * account.
 */
async function version5(tx: Tx, s: string): Promise<void> {
  await tx.query(`create table ${s}.linked_revocations (
      source_account_id text not null references ${s}.source_accounts(id) on delete cascade,
      layout_slot text not null,
      table_name text not null,
      slot text not null,
      revoked_at timestamptz not null,
      primary key (source_account_id, layout_slot, table_name, slot)
    )`);
}

/**
 * Layouts that grow: each has a version (`sv`), 1 when made, one more with each draft that adds
 * tables or optional fields to it, and each version's changes and a digest of its tables are kept
 * (`layout_changes`). A layout made before has never changed: it is at version 1, its tables as made.
 */
async function version6(tx: Tx, s: string): Promise<void> {
  await tx.query(`alter table ${s}.layouts add column sv integer not null default 1`);
  await tx.query(`create table ${s}.layout_changes (
      source_account_id text not null,
      slot text not null,
      sv integer not null,
      changes jsonb not null,
      digest text not null,
      created_at timestamptz not null,
      primary key (source_account_id, slot, sv),
      foreign key (source_account_id, slot) references ${s}.layouts on delete cascade
    )`);
  const { rows } = await tx.query<{
    source_account_id: string;
    slot: string;
    created_at: Date;
    definitions: TableDocument[];
  }>(
    `select l.source_account_id, l.slot, l.created_at,
       coalesce(jsonb_agg(t.definition order by t.name) filter (where t.name is not null), '[]') as definitions
     from ${s}.layouts l left join ${s}.layout_tables t using (source_account_id, slot)
     group by l.source_account_id, l.slot, l.created_at`,
  );
  for (const r of rows) {
    await tx.query(
      `insert into ${s}.layout_changes (source_account_id, slot, sv, changes, digest, created_at)
       values ($1, $2, 1, $3, $4, $5)`,
      [
        r.source_account_id,
        r.slot,
        JSON.stringify(
          r.definitions.map((t) => ({ target: { table: t.name }, change: "add_table" })),
        ),
        layoutDigest(r.definitions),
        r.created_at,
      ],
    );
  }
}

/**
 * What a sync needs to revoke the right row at the right version.
 *
 * - `records.made_seq`: the write that made the record as it is now, new or made again after the
 *   source deleted it. `records` keeps one row per key, so a deletion and the same key made again
 *   before a sync reach it as one record; a mapped row of an earlier `made_seq` is the deleted
 *   record's row, which is revoked rather than written over.
 * - `row_map.made_seq`: the record's `made_seq` the row stands for; null once the row was revoked
 *   for a deletion, so a record made again does not revoke it a second time.
 * - `sync_connections`: every service connection an account's subscriptions wrote with, kept after
 *   the subscription is gone. A deletion revokes its row before the first change in the row's
 *   history by anyone else, so the revoke waits for the user; a subscription made again into the
 *   same table takes over rows an earlier one wrote, whose writes are syncs too.
 *
 * Records and rows kept before have no `made_seq` (0); a row already revoked for its record's
 * deletion is marked so. The connections of the subscriptions there are kept.
 */
async function version7(tx: Tx, s: string): Promise<void> {
  await tx.query(`alter table ${s}.records add column made_seq bigint not null default 0`);
  await tx.query(`alter table ${s}.row_map add column made_seq bigint default 0`);
  await tx.query(
    `update ${s}.row_map m set made_seq = null
     from ${s}.subscriptions sub, ${s}.records r
     where m.subscription_id = sub.id and r.source_account_id = sub.source_account_id
       and r.slot = sub.source_slot and r.table_name = sub.source_table and r.record_key = m.record_key
       and r.deleted and r.seq <= sub.position`,
  );
  await tx.query(`create table ${s}.sync_connections (
    account text not null,
    connection text not null,
    primary key (account, connection)
  )`);
  await tx.query(
    `insert into ${s}.sync_connections (account, connection)
     select distinct account, kernel_connection from ${s}.subscriptions where kernel_connection is not null`,
  );
}

/**
 * What listing a person's sources and a linked table's catalog figures count, kept as records are
 * written rather than counted on each call: a count of a table's records reads every one of them,
 * which on a source account of millions of records took seconds a call.
 *
 * - `record_counts`: per table of a layout, its records kept (`live`), those the source deleted
 *   (`deleted`), and the records kept that have an event time (`timed`). The gateway changes them
 *   in the write that changes the records (gateway.ts, `write`), which holds the source account, so
 *   two writes never change one row at once. A table with no row has no records. Filled here from
 *   the records there are.
 * - `records_by_table_seq` in place of `records_by_seq`: a table's changes after a position, which
 *   a sync reads and a subscription's `behind` counts. By the source account's changes alone, the
 *   changes of its other tables after the position were read too; nothing reads by that order.
 */
async function version8(tx: Tx, s: string): Promise<void> {
  await tx.query(`create table ${s}.record_counts (
    source_account_id text not null,
    slot text not null,
    table_name text not null,
    live bigint not null,
    deleted bigint not null,
    timed bigint not null,
    primary key (source_account_id, slot, table_name),
    foreign key (source_account_id, slot) references ${s}.layouts on delete cascade
  )`);
  await tx.query(
    `insert into ${s}.record_counts (source_account_id, slot, table_name, live, deleted, timed)
     select source_account_id, slot, table_name, count(*) filter (where not deleted),
            count(*) filter (where deleted), count(*) filter (where not deleted and event_at is not null)
     from ${s}.records group by source_account_id, slot, table_name`,
  );
  await tx.query(`drop index ${s}.records_by_seq`);
  await tx.query(
    `create index records_by_table_seq on ${s}.records (source_account_id, slot, table_name, seq)`,
  );
}
