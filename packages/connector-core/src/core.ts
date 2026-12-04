// `createConnectorCore`: what a host server calls. It hands over a database, a key and the
// service's address; it mounts `handle` where connectors reach it, calls the account functions
// from its own routes (it knows who is signed in, connector-core does not), and calls `catchUp`
// on a timer.

import { randomBytes } from "node:crypto";
import type { CoreDatabase } from "./database.ts";
import { handleGateway } from "./gateway.ts";
import { type Context, CoreError, type TableDocument } from "./model.ts";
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
  /** 32 bytes: seals records and subscription tokens at rest. */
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
    readonly tables: readonly TableDocument[];
  }[];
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
    migrate: () => migrate(ctx.db, s),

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
        const layouts = new Map<string, TableDocument[]>();
        for (const t of tables) layouts.set(t.slot, [...(layouts.get(t.slot) ?? []), t.definition]);
        out.push({
          id: r.id,
          source: r.source,
          records: Number(r.records),
          layouts: [...layouts].map(([slot, ts]) => ({ slot, tables: ts })),
        });
      }
      return out;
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
      return ctx.db.transaction(async (tx) => {
        const { rows } = await tx.query<{ kernel_connection: string | null }>(
          `delete from ${s}.subscriptions where account = $1 returning kernel_connection`,
          [account],
        );
        await tx.query(`delete from ${s}.source_accounts where account = $1`, [account]);
        return {
          connections: rows.flatMap((r) => (r.kernel_connection ? [r.kernel_connection] : [])),
        };
      });
    },
  };
}
