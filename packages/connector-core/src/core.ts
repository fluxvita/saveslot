// `createConnectorCore`: what a host server calls. It hands over a database, a key and the
// service's address; it mounts `handle` where connectors reach it, calls the account functions
// from its own routes (it knows who is signed in, connector-core does not), and calls `catchUp`
// on a timer.

import { randomBytes } from "node:crypto";
import type { CoreDatabase } from "./database.ts";
import { epochMs, MIN_INSTANT, parseInstant, toTimestamp } from "./event-time.ts";
import { handleGateway } from "./gateway.ts";
import { type Context, CoreError, isObject, type TableDocument } from "./model.ts";
import { migrate, SCHEMA_NAME } from "./schema.ts";
import { digest, newId, sealer } from "./seal.ts";
import {
  ensureTargetTable,
  type SaveslotEndpoint,
  type Subscription as SubscriptionRow,
  syncSubscription,
  targetTable,
} from "./sync.ts";

export interface ConnectorCoreOptions {
  readonly database: CoreDatabase;
  /** The PostgreSQL schema connector-core's tables go in (`connector_core` when left out). */
  readonly schema?: string;
  /**
   * 32 bytes: seals subscription tokens at rest. Records are kept in the clear; the key also opens
   * the records an earlier build sealed, once, when `migrate` moves them out.
   */
  readonly key: Uint8Array;
  /** The service the subscriptions write to. */
  readonly saveslot: SaveslotEndpoint;
  readonly now?: () => Date;
  /** Called after a subscription took changes into its slot. */
  readonly onSynced?: (event: SyncedEvent) => void;
  /** A sync that failed; it is tried again on the next change or catch-up. */
  readonly onSyncError?: (subscription: string, error: unknown) => void;
}

export interface SyncedEvent {
  readonly account: string;
  readonly subscription: string;
  readonly slot: string;
  /** Records the service took. */
  readonly records: number;
  /** Records the service refused, set aside (`skipped`). */
  readonly skipped: number;
}

/** A record of the source a subscription's slot refused: set aside, and sent again when it changes. */
export interface SkippedRecord {
  /** The record's source key: its key fields' values, in the key's order, as JSON. */
  readonly recordKey: string;
  /** The service's error code and message. */
  readonly code: string;
  readonly message: string;
  readonly at: string;
}

export interface ConnectionView {
  readonly id: string;
  readonly sourceAccount: string;
  readonly source: string;
  readonly installation: string;
  readonly label: string;
  readonly status: "connected" | "disconnected";
  readonly createdAt: string;
  readonly lastReportAt: string | null;
}

export interface SourceAccountView {
  readonly id: string;
  readonly source: string;
  /** Records kept, deleted ones not counted. */
  readonly records: number;
  readonly layouts: readonly {
    readonly slot: string;
    /**
     * The tables as the connector declared them, with what they and their fields are called in
     * people's languages (`labels`, when it gave them; `displayName` picks one).
     */
    readonly tables: readonly TableDocument[];
    /** Per table name: the records kept, and those the source deleted. */
    readonly counts: Readonly<Record<string, TableCounts>>;
  }[];
}

export interface TableCounts {
  /** Records kept, deleted ones not counted. */
  readonly records: number;
  /** Records the source deleted; `records` lists them too, marked. */
  readonly deleted: number;
}

export interface RecordsQuery {
  /** A slot of the source account's layout. */
  readonly slot: string;
  /** A table of that slot. */
  readonly table: string;
  /** The `next` of the page before; the first page when left out. */
  readonly cursor?: string;
  /** Records on the page: 50 when left out, at most 200. */
  readonly limit?: number;
  /**
   * Only the records whose event time is in this range, `from` included and `to` not; either end
   * may be left out, for a range open on that side; no other key is taken. Each is an instant to
   * the millisecond: a `Date`, or RFC 3339 text with its offset (`2026-12-01T00:00:00+08:00`,
   * `…Z`). The table must be an event table. Records with no event time (deleted at the source, or
   * with no value in the time field) are left out. The pages then come in order of event time,
   * records of the same time by source key, and a cursor goes on only with a range: the range may
   * change between pages. Unlike the key order, a record whose event time moves between pages may
   * be missed or given twice.
   */
  readonly time?: { readonly from?: string | Date; readonly to?: string | Date };
}

export interface RecordView {
  /** The source key's values, by field. */
  readonly key: Readonly<Record<string, unknown>>;
  /**
   * Every field the source reported, the key's included. For a record the source deleted, only
   * its key: what the source deleted is not kept.
   */
  readonly fields: Readonly<Record<string, unknown>>;
  /** The source deleted it. */
  readonly deleted: boolean;
  /** When it last changed, its deletion included. */
  readonly updatedAt: string;
  /** Its last change's sequence number: moves on with every change. */
  readonly seq: number;
}

export interface RecordsPage {
  /**
   * The table, as the connector declared it: its fields' types and descriptions, and what it and
   * its fields are called in people's languages (`labels`; `displayName` picks one).
   */
  readonly table: TableDocument;
  /** In the order of their source key. */
  readonly records: readonly RecordView[];
  /** The cursor of the next page; null on the last. */
  readonly next: string | null;
}

export interface SubscriptionView {
  readonly id: string;
  readonly sourceAccount: string;
  readonly source: string;
  readonly sourceSlot: string;
  readonly sourceTable: string;
  readonly fields: readonly string[];
  readonly targetSlot: string;
  readonly targetTable: string;
  readonly lastSyncAt: string | null;
  readonly lastError: string | null;
  /** Changes in the source after what was synced. */
  readonly behind: number;
  /** Records the slot refused, set aside (`skipped` lists them); the others went on. */
  readonly skipped: number;
  /**
   * The service connection the subscription writes with: the host can tell it from the
   * connections people made themselves (agents, keys), and revokes it when the subscription ends.
   * Null only for a subscription made by an earlier build, which did not ask for its ID.
   */
  readonly connection: string | null;
}

export interface SubscribeRequest {
  readonly account: string;
  readonly sourceAccount: string;
  readonly sourceSlot: string;
  readonly sourceTable: string;
  /** The fields taken; the source key is always taken. */
  readonly fields: readonly string[];
  readonly targetSlot: string;
  /** The table in the target slot; the source table's name when left out. */
  readonly targetTable?: string;
  /**
   * A connection of the service issued for this subscription in the user's session: this slot
   * only, read and write, and schema when the target table is to be created.
   */
  readonly connection: { readonly token: string; readonly id: string };
  /**
   * What the target table and its fields are called in the slot, in the person's language: its
   * description and each field's. The connector's own descriptions when left out.
   */
  readonly labels?: {
    readonly table?: string;
    readonly fields?: Readonly<Record<string, string>>;
  };
}

export interface ConnectorCore {
  /** Creates the tables when they are not there; call once at start. */
  migrate(): Promise<void>;
  /** Answers a connector: mount it where connectors reach connector-core. */
  handle(request: Request): Promise<Response>;
  /**
   * Connects a device installation or vendor authorization of `account` to a source, and gives
   * the credential the connector uses. Connecting the same installation again gives a new
   * credential to the same connection; the old one stops working.
   */
  connect(input: {
    readonly account: string;
    readonly source: string;
    readonly installation: string;
    readonly label: string;
  }): Promise<{ readonly connection: ConnectionView; readonly token: string }>;
  connections(account: string): Promise<ConnectionView[]>;
  /** Stops a connection: its credential answers 401 from now on. What it reported is kept. */
  disconnect(account: string, connection: string): Promise<void>;
  sources(account: string): Promise<SourceAccountView[]>;
  /**
   * The records one table of a source account has, read-only and paged, for the host to show the
   * person: deleted ones included and marked. `404` when the source account is not the account's.
   */
  records(account: string, sourceAccount: string, query: RecordsQuery): Promise<RecordsPage>;
  /** Subscribes a slot to part of a source: creates the target table and fills it. */
  subscribe(request: SubscribeRequest): Promise<SubscriptionView>;
  subscriptions(account: string, slot?: string): Promise<SubscriptionView[]>;
  /** The records a subscription's slot refused, set aside, oldest first. */
  skipped(account: string, subscription: string): Promise<SkippedRecord[]>;
  /**
   * Stops a subscription; gives the service connection it wrote with, which the host must revoke
   * (its token is no longer kept here, so nothing else can). Synced rows stay. A host that would
   * rather revoke first reads the connection from `subscriptions` before.
   */
  unsubscribe(
    account: string,
    subscription: string,
  ): Promise<{ readonly connection: string | null }>;
  /** Syncs every subscription that is behind; for the host's timer. */
  catchUp(): Promise<void>;
  /** Waits for the syncs under way (tests, shutdown). */
  idle(): Promise<void>;
  /**
   * Removes everything kept for an account (account deletion); gives the service connections of
   * the subscriptions removed, which the host must revoke, as with `unsubscribe`.
   */
  forgetAccount(account: string): Promise<{ readonly connections: readonly string[] }>;
  /**
   * Removes one source account of `account` and everything kept for it, in one transaction: its
   * connections (their credentials answer 401 from then on), layouts, records, idempotency keys, and
   * the subscriptions that take from it, with what they set aside and their row maps. Gives the
   * service connections of those subscriptions, which the host must revoke, as with `unsubscribe`:
   * they are given once, so a host that must not lose them reads them from `subscriptions` first
   * (README, "Disconnect, or forget a source"). Waits for this process's syncs of those
   * subscriptions. Rows already synced into a slot stay there. `404` (`reason: source_account`)
   * when the source account is not the account's, or is already removed.
   */
  forgetSourceAccount(
    account: string,
    sourceAccount: string,
  ): Promise<{ readonly connections: readonly string[] }>;
}

export function createConnectorCore(options: ConnectorCoreOptions): ConnectorCore {
  const s = options.schema ?? "connector_core";
  if (!SCHEMA_NAME.test(s)) throw new Error(`connector-core: ${s} is not a schema name`);
  const ctx: Context = {
    db: options.database,
    s,
    sealer: sealer(options.key),
    now: options.now ?? (() => new Date()),
  };
  /** Per subscription, the sync under way; a change while one runs runs it again after. */
  const running = new Map<string, Promise<void>>();
  const again = new Set<string>();
  /** Syncs started by a change and not settled yet, so `idle` waits for them too. */
  const triggered = new Set<Promise<void>>();

  const runSync = (sub: SubscriptionRow): Promise<void> => {
    const under = running.get(sub.id);
    if (under) {
      again.add(sub.id);
      return under;
    }
    const run = (async () => {
      try {
        do {
          again.delete(sub.id);
          const fresh = await loadSubscription(sub.id);
          if (!fresh) return;
          try {
            const { sent, skipped } = await syncSubscription(ctx, options.saveslot, fresh);
            if (sent > 0 || skipped > 0) {
              options.onSynced?.({
                account: fresh.account,
                subscription: fresh.id,
                slot: fresh.target_slot,
                records: sent,
                skipped,
              });
            }
          } catch (err) {
            await ctx.db.query(`update ${s}.subscriptions set last_error = $2 where id = $1`, [
              fresh.id,
              err instanceof Error ? err.message : String(err),
            ]);
            options.onSyncError?.(fresh.id, err);
            return;
          }
        } while (again.has(sub.id));
      } finally {
        running.delete(sub.id);
      }
    })();
    running.set(sub.id, run);
    return run;
  };

  /**
   * Waits for this process's syncs of subscriptions just removed: a batch one of them read before
   * the removal is sent by then (and its run ends, finding its subscription gone).
   */
  const settle = async (ids: readonly string[]) => {
    await Promise.all(ids.map((id) => running.get(id)?.catch(() => {})));
  };

  const loadSubscription = async (id: string): Promise<SubscriptionRow | undefined> => {
    const { rows } = await ctx.db.query<SubscriptionRow>(
      `select id, account, source_account_id, source_slot, source_table, fields, target_slot, target_table,
              kernel_token, position::text as position
       from ${s}.subscriptions where id = $1`,
      [id],
    );
    return rows[0];
  };

  const syncSourceAccount = async (sourceAccountId: string) => {
    const { rows } = await ctx.db.query<{ id: string }>(
      `select id from ${s}.subscriptions where source_account_id = $1`,
      [sourceAccountId],
    );
    await Promise.all(rows.map((r) => runSync({ id: r.id } as SubscriptionRow)));
  };

  const view = async (
    account: string,
    where: string,
    params: unknown[],
  ): Promise<SubscriptionView[]> => {
    const { rows } = await ctx.db.query<{
      id: string;
      source_account_id: string;
      source: string;
      source_slot: string;
      source_table: string;
      fields: string[];
      target_slot: string;
      target_table: string;
      last_sync_at: Date | null;
      last_error: string | null;
      kernel_connection: string | null;
      behind: string;
      skipped: string;
    }>(
      `select s.id, s.source_account_id, a.source, s.source_slot, s.source_table, s.fields, s.target_slot,
              s.target_table, s.last_sync_at, s.last_error, s.kernel_connection,
              (select count(*) from ${s}.records r where r.source_account_id = s.source_account_id
                 and r.slot = s.source_slot and r.table_name = s.source_table and r.seq > s.position)::text as behind,
              (select count(*) from ${s}.skipped k where k.subscription_id = s.id)::text as skipped
       from ${s}.subscriptions s join ${s}.source_accounts a on a.id = s.source_account_id
       where s.account = $1 ${where} order by s.created_at`,
      [account, ...params],
    );
    return rows.map((r) => ({
      id: r.id,
      sourceAccount: r.source_account_id,
      source: r.source,
      sourceSlot: r.source_slot,
      sourceTable: r.source_table,
      fields: r.fields,
      targetSlot: r.target_slot,
      targetTable: r.target_table,
      lastSyncAt: r.last_sync_at ? new Date(r.last_sync_at).toISOString() : null,
      lastError: r.last_error,
      behind: Number(r.behind),
      skipped: Number(r.skipped),
      connection: r.kernel_connection,
    }));
  };

  return {
    migrate: () => migrate(ctx.db, s, ctx.sealer),

    async handle(request) {
      return handleGateway(ctx, request, (sourceAccountId) => {
        const run = syncSourceAccount(sourceAccountId).catch((err: unknown) =>
          options.onSyncError?.(sourceAccountId, err),
        );
        triggered.add(run);
        void run.finally(() => triggered.delete(run));
      });
    },

    async connect({ account, source, installation, label }) {
      const now = ctx.now();
      const token = `cc_${randomBytes(32).toString("base64url")}`;
      const id = await ctx.db.transaction(async (tx) => {
        await tx.query(
          `insert into ${s}.source_accounts (id, account, source, created_at) values ($1, $2, $3, $4)
           on conflict (account, source) do nothing`,
          [newId("sa"), account, source, now],
        );
        const { rows: sa } = await tx.query<{ id: string }>(
          `select id from ${s}.source_accounts where account = $1 and source = $2`,
          [account, source],
        );
        const { rows } = await tx.query<{ id: string }>(
          `insert into ${s}.connections (id, source_account_id, installation, label, token_digest, status, created_at)
           values ($1, $2, $3, $4, $5, 'connected', $6)
           on conflict (source_account_id, installation)
           do update set label = excluded.label, token_digest = excluded.token_digest, status = 'connected'
           returning id`,
          [newId("cn"), sa[0]?.id, installation, label, digest(token), now],
        );
        return rows[0]?.id as string;
      });
      const connection = (await this.connections(account)).find((c) => c.id === id);
      if (!connection) throw new Error("connector-core: the connection just made is not there");
      return { connection, token };
    },

    async connections(account) {
      const { rows } = await ctx.db.query<{
        id: string;
        source_account_id: string;
        source: string;
        installation: string;
        label: string;
        status: "connected" | "disconnected";
        created_at: Date;
        last_report_at: Date | null;
      }>(
        `select c.id, c.source_account_id, a.source, c.installation, c.label, c.status, c.created_at, c.last_report_at
         from ${s}.connections c join ${s}.source_accounts a on a.id = c.source_account_id
         where a.account = $1 order by c.created_at desc`,
        [account],
      );
      return rows.map((r) => ({
        id: r.id,
        sourceAccount: r.source_account_id,
        source: r.source,
        installation: r.installation,
        label: r.label,
        status: r.status,
        createdAt: new Date(r.created_at).toISOString(),
        lastReportAt: r.last_report_at ? new Date(r.last_report_at).toISOString() : null,
      }));
    },

    async disconnect(account, connection) {
      const { rows } = await ctx.db.query(
        `update ${s}.connections c set status = 'disconnected', token_digest = $3
         from ${s}.source_accounts a
         where c.id = $2 and a.id = c.source_account_id and a.account = $1 returning c.id`,
        // The digest of a token nobody holds: the old one no longer matches anything.
        [account, connection, `revoked:${newId("x")}`],
      );
      if (rows.length === 0)
        throw new CoreError(404, "not_found", "no such connection", { reason: "connection" });
    },

    async sources(account) {
      const { rows } = await ctx.db.query<{ id: string; source: string; records: string }>(
        `select a.id, a.source,
                (select count(*) from ${s}.records r where r.source_account_id = a.id and not r.deleted)::text as records
         from ${s}.source_accounts a where a.account = $1 order by a.created_at`,
        [account],
      );
      const out: SourceAccountView[] = [];
      for (const r of rows) {
        const { rows: tables } = await ctx.db.query<{ slot: string; definition: TableDocument }>(
          `select slot, definition from ${s}.layout_tables where source_account_id = $1 order by slot, name`,
          [r.id],
        );
        const { rows: counted } = await ctx.db.query<{
          slot: string;
          table_name: string;
          records: string;
          deleted: string;
        }>(
          `select slot, table_name, count(*) filter (where not deleted)::text as records,
                  count(*) filter (where deleted)::text as deleted
           from ${s}.records where source_account_id = $1 group by slot, table_name`,
          [r.id],
        );
        const counts = new Map(counted.map((c) => [`${c.slot}\n${c.table_name}`, c]));
        const layouts = new Map<string, TableDocument[]>();
        for (const t of tables) layouts.set(t.slot, [...(layouts.get(t.slot) ?? []), t.definition]);
        out.push({
          id: r.id,
          source: r.source,
          records: Number(r.records),
          layouts: [...layouts].map(([slot, ts]) => ({
            slot,
            tables: ts,
            counts: Object.fromEntries(
              ts.map((t) => {
                const c = counts.get(`${slot}\n${t.name}`);
                return [
                  t.name,
                  { records: Number(c?.records ?? 0), deleted: Number(c?.deleted ?? 0) },
                ];
              }),
            ),
          })),
        });
      }
      return out;
    },

    async records(account, sourceAccount, query) {
      if (!isObject(query) || typeof query.slot !== "string" || typeof query.table !== "string") {
        throw new CoreError(400, "invalid_argument", "a slot and a table are needed", {
          reason: "table",
        });
      }
      const limit = query.limit ?? DEFAULT_PAGE;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
        throw new CoreError(
          400,
          "invalid_argument",
          `limit must be a whole number from 1 to ${MAX_PAGE}`,
          { reason: "limit" },
        );
      }
      const { rows: accounts } = await ctx.db.query<{ id: string }>(
        `select id from ${s}.source_accounts where id = $2 and account = $1`,
        [account, sourceAccount],
      );
      if (accounts.length === 0)
        throw new CoreError(404, "not_found", "no such source account", {
          reason: "source_account",
        });
      const { rows: tables } = await ctx.db.query<{ slot: string; definition: TableDocument }>(
        `select slot, definition from ${s}.layout_tables
         where source_account_id = $1 and lower(slot) = lower($2) and lower(name) = lower($3)`,
        [sourceAccount, query.slot, query.table],
      );
      const found = tables[0];
      if (!found)
        throw new CoreError(404, "not_found", "no such source table", { reason: "source_table" });
      const { slot, definition: table } = found;
      const range = query.time === undefined ? undefined : timeRange(query.time, table);
      const after =
        query.cursor === undefined
          ? undefined
          : readCursor(query.cursor, sourceAccount, slot, table.name, range !== undefined);
      type Row = {
        record_key: string;
        data: Record<string, unknown> | null;
        deleted: boolean;
        seq: string;
        updated_at: Date;
        event_ms: string | null;
      };
      const columns = `record_key, data, deleted, seq::text as seq, updated_at, ${epochMs("event_at")} as event_ms`;
      const params: unknown[] = [sourceAccount, slot, table.name, limit + 1];
      const param = (v: unknown) => `$${params.push(v)}`;
      let rows: Row[];
      if (range === undefined) {
        // By the key's bytes ("C"), not the database's collation: the order the cursor goes on in
        // does not change with the server, and a record changed between pages keeps its place.
        // The column is in "C" (layout version 3), so the primary key serves this order.
        ({ rows } = await ctx.db.query<Row>(
          `select ${columns} from ${s}.records
           where source_account_id = $1 and slot = $2 and table_name = $3
             ${after === undefined ? "" : `and record_key collate "C" > ${param(after.key)}`}
           order by record_key collate "C" limit $4`,
          params,
        ));
      } else {
        // By event time, then the key: the order of `records_by_event_at` (layout version 4),
        // which holds only the records that have an event time.
        const where = [
          ...(range.from === undefined ? [] : [`event_at >= ${toTimestamp(param(range.from))}`]),
          ...(range.to === undefined ? [] : [`event_at < ${toTimestamp(param(range.to))}`]),
          ...(after === undefined
            ? []
            : [`(event_at, record_key) > (${toTimestamp(param(after.at))}, ${param(after.key)})`]),
        ];
        ({ rows } = await ctx.db.query<Row>(
          `select ${columns} from ${s}.records
           where source_account_id = $1 and slot = $2 and table_name = $3 and event_at is not null
             ${where.map((w) => `and ${w}`).join(" ")}
           order by event_at, record_key limit $4`,
          params,
        ));
      }
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        table,
        records: page.map((r) => {
          const values = JSON.parse(r.record_key) as unknown[];
          const key = Object.fromEntries(table.external_key.map((f, i) => [f, values[i]]));
          return {
            key,
            // A deleted record's data was dropped with its revoke: its key is all there is.
            fields: r.deleted ? { ...key } : (r.data ?? {}),
            deleted: r.deleted,
            updatedAt: new Date(r.updated_at).toISOString(),
            seq: Number(r.seq),
          };
        }),
        next:
          rows.length > limit && last
            ? writeCursor(
                sourceAccount,
                slot,
                table.name,
                last.record_key,
                range === undefined || last.event_ms === null ? null : Number(last.event_ms),
              )
            : null,
      };
    },

    async subscribe(req) {
      // Its ID is how the host revokes it when the subscription ends: one not named here would
      // stay valid on the service with nothing left to name it by.
      if (typeof req.connection?.id !== "string" || req.connection.id === "") {
        throw new CoreError(400, "invalid_argument", "the subscription's connection needs its id", {
          reason: "malformed",
          param: "connection.id",
        });
      }
      const { rows } = await ctx.db.query<{ definition: TableDocument }>(
        `select t.definition from ${s}.layout_tables t join ${s}.source_accounts a on a.id = t.source_account_id
         where a.account = $1 and t.source_account_id = $2 and t.slot = $3 and t.name = $4`,
        [req.account, req.sourceAccount, req.sourceSlot, req.sourceTable],
      );
      const source = rows[0]?.definition;
      if (!source)
        throw new CoreError(404, "not_found", "no such source table", { reason: "source_table" });
      const declared = new Set(source.fields.map((f) => f.name));
      const unknown = req.fields.filter((f) => !declared.has(f));
      if (unknown.length > 0 || req.fields.length === 0) {
        throw new CoreError(400, "invalid_argument", "fields must be fields of the source table", {
          reason: "fields",
          fields: unknown,
        });
      }
      // Key fields only: the source key is always taken, and nothing else would be written.
      if (req.fields.every((f) => source.external_key.includes(f))) {
        throw new CoreError(
          400,
          "invalid_argument",
          "fields must name at least one field outside the source key",
          { reason: "fields", fields: [] },
        );
      }
      const name = req.targetTable ?? source.name;
      await ensureTargetTable(
        options.saveslot,
        req.connection.token,
        req.targetSlot,
        targetTable(source, req.fields, name, req.labels),
      );
      const id = newId("sb");
      await ctx.db.query(
        `insert into ${s}.subscriptions (id, account, source_account_id, source_slot, source_table, fields, target_slot,
           target_table, kernel_connection, kernel_token, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          id,
          req.account,
          req.sourceAccount,
          req.sourceSlot,
          source.name,
          JSON.stringify([...new Set(req.fields)]),
          req.targetSlot,
          name,
          req.connection.id,
          ctx.sealer.seal(req.connection.token, `subscription:${id}`),
          ctx.now(),
        ],
      );
      // The backfill: everything the source has, from the start.
      await runSync({ id } as SubscriptionRow);
      const made = (await view(req.account, "and s.id = $2", [id]))[0];
      if (!made) throw new Error("connector-core: the subscription just made is not there");
      return made;
    },

    subscriptions: (account, slot) =>
      slot === undefined ? view(account, "", []) : view(account, "and s.target_slot = $2", [slot]),

    async skipped(account, subscription) {
      const { rows } = await ctx.db.query<{
        record_key: string;
        code: string;
        message: string;
        at: Date;
      }>(
        `select k.record_key, k.code, k.message, k.at from ${s}.skipped k
         join ${s}.subscriptions s on s.id = k.subscription_id
         where s.account = $1 and s.id = $2 order by k.at, k.seq`,
        [account, subscription],
      );
      return rows.map((r) => ({
        recordKey: r.record_key,
        code: r.code,
        message: r.message,
        at: new Date(r.at).toISOString(),
      }));
    },

    async unsubscribe(account, subscription) {
      const { rows } = await ctx.db.query<{ kernel_connection: string | null }>(
        `delete from ${s}.subscriptions where id = $2 and account = $1 returning kernel_connection`,
        [account, subscription],
      );
      if (rows.length === 0)
        throw new CoreError(404, "not_found", "no such subscription", { reason: "subscription" });
      return { connection: rows[0]?.kernel_connection ?? null };
    },

    async catchUp() {
      const { rows } = await ctx.db.query<{ id: string }>(
        `select s.id from ${s}.subscriptions s where exists (
           select 1 from ${s}.records r where r.source_account_id = s.source_account_id
             and r.slot = s.source_slot and r.table_name = s.source_table and r.seq > s.position)`,
      );
      await Promise.all(rows.map((r) => runSync({ id: r.id } as SubscriptionRow)));
      await ctx.db.query(`delete from ${s}.idempotency where created_at < $1`, [
        new Date(ctx.now().getTime() - 24 * 3600_000),
      ]);
    },

    async idle() {
      while (running.size > 0 || triggered.size > 0) {
        await Promise.all([...running.values(), ...triggered]);
      }
    },

    async forgetAccount(account) {
      const forgotten = await ctx.db.transaction(async (tx) => {
        // Its source accounts first, in one order, as `forgetSourceAccount` takes one: the two then
        // lock the same rows in the same order, and one waits for the other rather than deadlock.
        await tx.query(
          `select id from ${s}.source_accounts where account = $1 order by id for update`,
          [account],
        );
        const { rows } = await tx.query<{ id: string; kernel_connection: string | null }>(
          `delete from ${s}.subscriptions where account = $1 returning id, kernel_connection`,
          [account],
        );
        await tx.query(`delete from ${s}.source_accounts where account = $1`, [account]);
        return rows;
      });
      await settle(forgotten.map((r) => r.id));
      return { connections: connectionsOf(forgotten) };
    },

    async forgetSourceAccount(account, sourceAccount) {
      const forgotten = await ctx.db.transaction(async (tx) => {
        // Taken first, and held to the end. A write into it under way commits before (a write
        // takes it `for no key update`), and one after finds it gone. A subscription made meanwhile
        // waits for it too (its foreign key takes it `for key share`) and then fails, rather than
        // being inserted after the subscriptions were deleted and going with the cascade, its
        // service connection given to no one.
        const { rows: found } = await tx.query(
          `select id from ${s}.source_accounts where id = $2 and account = $1 for update`,
          [account, sourceAccount],
        );
        if (found.length === 0)
          throw new CoreError(404, "not_found", "no such source account", {
            reason: "source_account",
          });
        const { rows } = await tx.query<{ id: string; kernel_connection: string | null }>(
          `delete from ${s}.subscriptions where source_account_id = $1 returning id, kernel_connection`,
          [sourceAccount],
        );
        // The rest goes with it, by `on delete cascade`: its connections and their idempotency
        // keys, its layouts, and with them their tables and records.
        await tx.query(`delete from ${s}.source_accounts where id = $1`, [sourceAccount]);
        return rows;
      });
      await settle(forgotten.map((r) => r.id));
      return { connections: connectionsOf(forgotten) };
    },
  };
}

/** The service connections of removed subscriptions, those an earlier build recorded none for left out. */
function connectionsOf(rows: readonly { kernel_connection: string | null }[]): string[] {
  return rows.flatMap((r) => (r.kernel_connection ? [r.kernel_connection] : []));
}

/** Records on a page when the host does not say, and the most it may ask for. */
const DEFAULT_PAGE = 50;
const MAX_PAGE = 200;

/**
 * A page's cursor: the table it is of (its source account's, by name), the last record key it
 * gave and, on a page read by a range of event time, that record's event time in epoch
 * milliseconds; opaque to the host.
 */
function writeCursor(
  sourceAccount: string,
  slot: string,
  table: string,
  key: string,
  at: number | null,
): string {
  const cursor = { a: sourceAccount, s: slot, t: table, k: key };
  return Buffer.from(JSON.stringify(at === null ? cursor : { ...cursor, w: at })).toString(
    "base64url",
  );
}

/**
 * Where the page before ended; refused when it is not a cursor of this table, a table of the same
 * name of another source account's included, or is one of the other order (`byTime`: by event
 * time, when a range is given).
 */
function readCursor(
  cursor: string,
  sourceAccount: string,
  slot: string,
  table: string,
  byTime: boolean,
): { key: string; at: number | undefined } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    parsed = undefined;
  }
  if (
    !isObject(parsed) ||
    parsed["a"] !== sourceAccount ||
    parsed["s"] !== slot ||
    parsed["t"] !== table ||
    typeof parsed["k"] !== "string" ||
    (byTime ? !instantMs(parsed["w"]) : parsed["w"] !== undefined)
  ) {
    throw new CoreError(400, "invalid_argument", "the cursor is not one of this table's pages", {
      reason: "cursor",
    });
  }
  return { key: parsed["k"], at: typeof parsed["w"] === "number" ? parsed["w"] : undefined };
}

/** Epoch milliseconds of an instant PostgreSQL keeps (a `Date` cannot go past its latest). */
function instantMs(v: unknown): v is number {
  return Number.isSafeInteger(v) && (v as number) >= MIN_INSTANT && (v as number) <= 8.64e15;
}

/** The range of event time `records` is given, checked: its ends in epoch milliseconds. */
function timeRange(
  time: unknown,
  table: TableDocument,
): { from: number | undefined; to: number | undefined } {
  const refuse = (message: string): never => {
    throw new CoreError(400, "invalid_argument", message, { reason: "time" });
  };
  if (!isObject(time) || time instanceof Date) {
    return refuse("time must be a range: { from?, to? }");
  }
  // A misspelled end would otherwise read as an open one, and give more than was asked for.
  const unknown = Object.keys(time).filter((k) => k !== "from" && k !== "to");
  if (unknown.length > 0) {
    return refuse(`time takes from and to only, not ${unknown.join(", ")}`);
  }
  if (table.time.type !== "event") {
    return refuse(`the table ${table.name} is not an event table: its records have no event time`);
  }
  const end = (name: "from" | "to"): number | undefined => {
    const v = time[name];
    if (v === undefined) return undefined;
    const at =
      v instanceof Date ? v.getTime() : typeof v === "string" ? parseInstant(v) : undefined;
    if (at === undefined || !instantMs(at)) {
      return refuse(
        `time.${name} must be an instant: a Date, or RFC 3339 text with its offset, to the millisecond`,
      );
    }
    return at;
  };
  const from = end("from");
  const to = end("to");
  if (from !== undefined && to !== undefined && from > to) {
    return refuse("time.from is after time.to");
  }
  return { from, to };
}
