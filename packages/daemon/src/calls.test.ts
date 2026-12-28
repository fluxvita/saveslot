// Calls against a real tenant, as a surface makes them (02-architecture §5 «Permissions», «Handles»;
// 04-contract §12–§16): a credential's principal, a kernel call, the operation run, its result in
// the contract's shape or its contract error. Paging handles: a cursor pages on; the same cursor
// on another query is refused; a forged one is refused; an expired one is `handle_expired`.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  authenticate,
  ContractError,
  Credentials,
  CursorKeys,
  closeLocalTenant,
  flushLocalReads,
  HttpLinkedProvider,
  initLocalHome,
  kernelCall,
  type LocalTenant,
  linkedProviders,
  localCallers,
  localServedTenant,
  type Operation,
  openLocalTenant,
  outsideWebSet,
  type Principal,
  READ_ONLY_OPERATIONS,
  RetryOnLostConnection,
  runOperation,
  sessionFile,
} from "@fluxvita/saveslot-service";
import { recordTestRead } from "@fluxvita/saveslot-service/testing";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { SAMPLE_SLOT } from "./format-sample.fixture.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-calls-"));
const home = join(root, "home");
const NOW = "2026-11-16T12:00:00.000Z";
let t: LocalTenant;
let credentials: Credentials;
let cursors: CursorKeys;
let user: Principal;
const warnings: string[] = [];

async function principal(token: string): Promise<Principal> {
  const p = await authenticate({ credentials, tenant: t, authorization: `Bearer ${token}` });
  if (!("kind" in p)) throw new Error(p.reason);
  return p;
}

/** Calls `operation` as `who`; the result, or the refusal as `{code, ...detail}`. */
async function call(
  who: Principal,
  operation: Operation,
  body: unknown,
  o: {
    now?: string;
    task?: string;
    server?: boolean;
    /** As `/web` runs it: the web viewer's session. */
    web?: boolean;
    /** As a console session's call runs it. */
    narrowOnly?: boolean;
    idempotencyKey?: string;
    /** The refusal whole: its code, message and detail. */
    whole?: boolean;
    /** As `GET …/deletions/{id}` runs it: `pending` of this type only. */
    onlyType?: string;
  } = {},
): Promise<Record<string, unknown>> {
  try {
    const c = kernelCall({
      principal: who,
      tenant: t,
      operation,
      body,
      ...(o.task !== undefined ? { task: o.task } : {}),
      ...(o.idempotencyKey !== undefined ? { idempotencyKey: o.idempotencyKey } : {}),
      now: o.now ?? NOW,
      windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
      cursors,
    });
    // The server mode's tenant is served without `local` (server-callers.ts).
    const { local: _local, ...served } = localServedTenant(t, credentials);
    return (await runOperation({
      tenant: o.server === true ? served : localServedTenant(t, credentials),
      cursors,
      operation,
      call: c,
      warn: (e) => warnings.push(e),
      ...(o.web === true ? { web: true as const } : {}),
      ...(o.narrowOnly === true ? { narrowOnly: true as const } : {}),
      ...(o.onlyType !== undefined ? { onlyType: o.onlyType } : {}),
    })) as Record<string, unknown>;
  } catch (e) {
    if (e instanceof ContractError && o.whole === true)
      return { refused: { code: e.code, message: e.message, detail: e.detail } };
    if (e instanceof ContractError) return { refused: e.code, ...e.detail };
    throw e;
  }
}

beforeAll(async () => {
  await initLocalHome({ home, backend: testBackend(), lock: osFileLock, now: NOW });
  const r = await openLocalTenant({ home, backend: testBackend() });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  credentials = await Credentials.load(home);
  cursors = await CursorKeys.open(home);
  user = await principal(readFileSync(sessionFile(home), "utf8").trim());
  // Three reads in the audit, to page through.
  for (let i = 0; i < 3; i++) recordTestRead(t);
  await flushLocalReads(t);
}, T);
afterAll(async () => {
  await closeLocalTenant(t);
  rmSync(root, { recursive: true, force: true });
}, T);

describe("the local mode's callers", () => {
  it("authenticate on the tenant of the moment, and lend the tenant of the moment, not one kept", async () => {
    // The tenant is swapped between the request coming in and its use (as an import does).
    let current: LocalTenant = t;
    const callers = localCallers({ tenant: () => current, credentials });
    const session = readFileSync(sessionFile(home), "utf8").trim();
    const caller = await callers.resolve(`Bearer ${session}`);
    if (!("principal" in caller)) throw new Error(caller.reason);
    expect(caller.principal).toEqual(user);
    const swapped = { ...t, tenant: `tn_${"7".repeat(26)}` } as const;
    current = swapped;
    expect(await caller.use(async (served) => served.tenant)).toBe(swapped.tenant);
    expect(await callers.resolve(undefined)).toEqual({
      code: "unauthenticated",
      reason: "missing",
    });
  });
});

describe("paging handles against the kernel's positions", () => {
  it("a cursor pages on; on another query it is refused; forged, refused; expired, handle_expired", async () => {
    const first = await call(user, "reads.list", { limit: 1 });
    expect((first["reads"] as unknown[]).length).toBe(1);
    expect(first).not.toHaveProperty("next_position");
    const cursor = first["next_cursor"] as string;
    expect(cursor).toMatch(/^cur_/);

    const second = await call(user, "reads.list", { limit: 1, cursor });
    expect((second["reads"] as unknown[]).length).toBe(1);
    expect(second["reads"]).not.toEqual(first["reads"]);

    // The same handle on another query: its position is bound to the first query's parameters.
    expect(
      await call(user, "reads.list", { limit: 1, cursor, since: "2026-01-01T00:00:00.000Z" }),
    ).toMatchObject({ refused: "invalid_argument", param: "cursor" });

    // Forged: a position of the kernel's own form, not signed by this service.
    const [, mac] = cursor.slice(4).split(".") as [string, string];
    const forged = `cur_${Buffer.from(JSON.stringify({ v: 1, k: "k0000000000000000", p: "x", x: "2099-01-01T00:00:00.000Z" })).toString("base64url")}.${mac}`;
    expect(await call(user, "reads.list", { limit: 1, cursor: forged })).toEqual({
      refused: "invalid_argument",
      reason: "malformed",
      param: "cursor",
    });

    // An hour later.
    expect(
      await call(user, "reads.list", { limit: 1, cursor }, { now: "2026-11-16T13:00:00.000Z" }),
    ).toEqual({ refused: "handle_expired", reason: "expired", param: "cursor" });
  });

  it("per_connection with a cursor: invalid_argument (mutually_exclusive), naming the cursor", async () => {
    const cursor = (await call(user, "reads.list", { limit: 1 }))["next_cursor"] as string;
    expect(await call(user, "reads.list", { per_connection: 5, cursor })).toEqual({
      refused: "invalid_argument",
      reason: "mutually_exclusive",
      param: "cursor",
    });
  });
});

describe("connections in the contract's shape, and who may call what", () => {
  it("issued: the contract's Connection with its token once; listed without it", async () => {
    const issued = await call(user, "connections.issue", {
      name: "desk",
      scopes: ["saveslot.read"],
    });
    expect(issued).toMatchObject({
      name: "desk",
      scopes: ["saveslot.read"],
      via: "token",
      created_at: NOW,
      token: expect.stringMatching(/^slt_/),
    });
    expect(issued).not.toHaveProperty("state");
    expect(issued).not.toHaveProperty("registered_seq");
    const listed = await call(user, "connections.list", {});
    expect(listed["connections"]).toEqual(
      [{ ...issued, token: undefined }].map(({ token: _, ...c }) => c),
    );
    expect(JSON.stringify(listed)).not.toContain(issued["token"] as string);

    // The connection: reads, but neither writes nor manages.
    const desk = await principal(issued["token"] as string);
    expect(await call(desk, "catalog", {})).not.toHaveProperty("refused");
    expect(await call(desk, "write", { ops: [] })).toEqual({
      refused: "insufficient_scope",
      required_scope: "saveslot.write",
    });
    expect(await call(desk, "connections.list", {})).toEqual({
      refused: "insufficient_scope",
      required_scope: "user_session",
    });

    // Revoked: the contract's state and time.
    const revoked = await call(user, "connections.revoke", { id: issued["id"] });
    expect(revoked).toMatchObject({ state: "revoked", revoked_at: NOW });
  });

  it("a slot named that does not exist: not_found; a parameter of another type: invalid_argument", async () => {
    expect(await call(user, "connections.issue", { name: "x", slots: ["health"] })).toEqual({
      refused: "not_found",
      reason: "slot",
      param: "slots",
    });
    expect(await call(user, "connections.update", { id: 1, name: "y" })).toMatchObject({
      refused: "invalid_argument",
      param: "id",
    });
  });

  it("the slots of a connection: by name without ASCII case or by slot_id, each once; anything else not_found alike", async () => {
    const document = {
      slot: "Ledger",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "expenses",
          kind: "base",
          description: "one row per expense",
          time: { type: "none" },
          fields: [{ name: "note", type: "text", description: "what for" }],
        },
      ],
    };
    const created = await call(user, "schema_draft", { document });
    const id = String(created["slot_id"]);
    expect(id).toMatch(/^sl_/);
    const range = async (name: string, slots: string[]) =>
      (await call(user, "connections.issue", { name, slots }))["slots"];
    const ledger = [{ slot: "Ledger", slot_id: id }];
    expect(await range("by-name", ["Ledger"])).toEqual(ledger);
    expect(await range("by-folded-name", ["lEDGEr"])).toEqual(ledger);
    expect(await range("by-id", [id])).toEqual(ledger);
    expect(await range("by-both", ["ledger", id, "LEDGER"])).toEqual(ledger);
    // An ID of no slot and a name of none: the same answer, message and all.
    const refusal = async (slots: string[]) => {
      try {
        await runOperation({
          tenant: localServedTenant(t, credentials),
          cursors,
          operation: "connections.issue",
          call: kernelCall({
            principal: user,
            tenant: t,
            operation: "connections.issue",
            body: { name: "none", slots },
            now: NOW,
            windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
            cursors,
          }),
          warn: () => {},
        });
        return undefined;
      } catch (e) {
        if (!(e instanceof ContractError)) throw e;
        return { code: e.code, message: e.message, detail: e.detail };
      }
    };
    const byName = await refusal(["ledgers"]);
    expect(byName).toEqual({
      code: "not_found",
      message: "no such slot",
      detail: { reason: "slot", param: "slots" },
    });
    expect(await refusal([`sl_${"0".repeat(16)}`])).toEqual(byName);
    expect(await refusal([id.toLowerCase()])).toEqual(byName);
  });

  it("a front end in a browser only narrows a range by itself, judged as it is written", async () => {
    const issued = await call(user, "connections.issue", {
      name: "porch sensor",
      slots: ["Ledger"],
    });
    const id = issued["id"];
    for (const o of [{ web: true }, { narrowOnly: true }]) {
      expect(await call(user, "connections.update", { id, slots: "all" }, o)).toMatchObject({
        refused: "insufficient_scope",
      });
      expect(await call(user, "connections.update", { id, slots: ["Ledger"] }, o)).toMatchObject({
        id,
      });
    }
    expect(await call(user, "connections.update", { id, slots: "all" })).toMatchObject({ id });
  });

  it('connections.update takes the name or the slots, one a call; slots by name, by ID or "all"', async () => {
    const document = {
      slot: "Garden",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "plants",
          kind: "base",
          description: "one row per plant",
          time: { type: "none" },
          fields: [{ name: "note", type: "text", description: "which" }],
        },
      ],
    };
    const garden = String((await call(user, "schema_draft", { document }))["slot_id"]);
    const issued = await call(user, "connections.issue", { name: "garden sensor" });
    const id = issued["id"];
    expect(await call(user, "connections.update", { id, name: "x", slots: "all" })).toEqual({
      refused: "invalid_argument",
      reason: "mutually_exclusive",
      param: "slots",
    });
    expect(await call(user, "connections.update", { id })).toEqual({
      refused: "invalid_argument",
      reason: "missing",
      param: "name",
    });
    for (const slots of ["garden", [1], null]) {
      expect(await call(user, "connections.update", { id, slots })).toMatchObject({
        refused: "invalid_argument",
        reason: "malformed",
        param: "slots",
      });
    }
    // The connection first, then the slots (04-contract-types §8.1).
    expect(
      await call(user, "connections.update", { id: `ci_${"5".repeat(26)}`, slots: ["nowhere"] }),
    ).toMatchObject({ refused: "not_found", reason: "connection" });
    expect(await call(user, "connections.update", { id, slots: ["nowhere"] })).toEqual({
      refused: "not_found",
      reason: "slot",
      param: "slots",
    });
    // By a folded name or by ID; the result lists the range by name.
    const range = [{ slot: "Garden", slot_id: garden }];
    expect((await call(user, "connections.update", { id, slots: ["gARDEN"] }))["slots"]).toEqual(
      range,
    );
    expect((await call(user, "connections.update", { id, slots: [garden] }))["slots"]).toEqual(
      range,
    );
    const listed = (await call(user, "connections.list", {}))["connections"] as Record<
      string,
      unknown
    >[];
    expect(listed.find((c) => c["id"] === id)?.["slots"]).toEqual(range);
    // The connection's next request sees the new range.
    const sensor = await principal(issued["token"] as string);
    expect(sensor.visibility).toEqual({ kind: "scoped", slots: [{ slot: garden }] });
    expect(await call(sensor, "connections.update", { id, slots: "all" })).toEqual({
      refused: "insufficient_scope",
      required_scope: "user_session",
    });
    expect(await call(user, "connections.update", { id, slots: "all" })).not.toHaveProperty(
      "slots",
    );
    expect((await principal(issued["token"] as string)).visibility).toEqual({ kind: "all" });
  });

  it("log.verify for the user session", async () => {
    expect(await call(user, "log.verify", {})).toMatchObject({ chain: { intact: true } });
  });

  it("log.end for the user session: the newest event; a connection is refused; no parameters", async () => {
    const end = await call(user, "log.end", {});
    expect(end).toEqual({ seq: expect.any(Number), recorded_at: NOW });
    const issued = await call(user, "connections.issue", { name: "log-end reader" });
    const reader = await principal(issued["token"] as string);
    expect(await call(reader, "log.end", {})).toEqual({
      refused: "insufficient_scope",
      required_scope: "user_session",
    });
    expect(await call(user, "log.end", { since: 1 })).toMatchObject({
      refused: "invalid_argument",
    });
  });

  it("tenants.list and tenants.rename are the server mode's", async () => {
    for (const op of ["tenants.list", "tenants.rename"] as const) {
      expect(await call(user, op, op === "tenants.list" ? {} : { name: "Home" })).toMatchObject({
        refused: "not_in_this_version",
        reason: "operation",
      });
    }
  });

  it("no path not implemented and no internal error was met", () => {
    expect(warnings).toEqual([]);
  });
});

describe("a statement the database refuses as it runs", () => {
  it("leaves none of the database's words on standard error: its SQLSTATE goes to the warnings", async () => {
    // The database's own text can quote what the statement held; here it says so outright.
    const said = 'invalid input syntax: "SECRET-7f3a, a value of the caller\'s"';
    const refusing: LocalTenant = {
      ...t,
      store: Object.assign(Object.create(t.store) as typeof t.store, {
        read: <T>(fn: (tx: Parameters<Parameters<typeof t.store.read>[0]>[0]) => Promise<T>) =>
          t.store.read((tx) =>
            fn({
              query: (text: string, p?: readonly unknown[]) => {
                if (text.includes('AS "c1"')) {
                  throw Object.assign(new Error(said), { sqlState: "22P02" });
                }
                return tx.query(text, p as never);
              },
            } as typeof tx),
          ),
      }),
    };
    const seen: { event: string; fields: Readonly<Record<string, string>> }[] = [];
    const written: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    const error = console.error;
    process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => {
      written.push(String(chunk));
      return (write as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stderr.write;
    console.error = (...args: unknown[]) => {
      written.push(
        args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : String(a))).join(" "),
      );
    };
    let refused: Record<string, unknown>;
    try {
      const operation = "sql" as const;
      refused = await runOperation({
        tenant: localServedTenant(refusing, credentials),
        cursors,
        operation,
        call: kernelCall({
          principal: user,
          tenant: refusing,
          operation,
          body: { sql: "SELECT 1 AS n" },
          now: NOW,
          windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
          cursors,
        }),
        warn: (event, fields) => seen.push({ event, fields }),
      }).then(
        () => ({ refused: "nothing" }),
        (e) =>
          e instanceof ContractError ? { refused: e.code, ...e.detail } : { thrown: String(e) },
      );
    } finally {
      process.stderr.write = write as typeof process.stderr.write;
      console.error = error;
    }
    expect(refused).toMatchObject({ refused: "sql_rejected", reason: "runtime" });
    expect(JSON.stringify(refused)).not.toContain("SECRET-7f3a");
    expect(written.join("\n")).not.toContain("SECRET-7f3a");
    expect(seen).toEqual([{ event: "sql_database_error", fields: { code: "22P02" } }]);
  });
});

// What the server mode runs once more on the tenant opened again when it meets the connection gone
// (02-architecture §7 «Connection»): only operations that append nothing to the log. Each is run here
// with parameters it takes, and the log's end is the same after it; an operation added to the
// list without a case here fails the first check.
describe("the operations run once more on a lost connection", () => {
  const PARAMS: Readonly<Record<string, Record<string, unknown>>> = {
    catalog: {},
    query: { table: "household.expenses" },
    history: { mode: "changes", table: "household.expenses", since: 0 },
    sql: { sql: "SELECT note FROM household.expenses" },
    lookup: { about: "household.expenses" },
    pending: {},
    "policy.get": { slot: "household" },
    sources: {},
    // The source the write below records is given when it is known.
    deletion_preview: { kind: "privacy" },
    "connections.list": {},
    "reads.list": {},
    activity: {},
    "log.verify": {},
    "log.end": {},
    "slots.list_deletions": { kind: "slot" },
    "deletions.overdue": {},
  };

  it("each has a case here, and none appends to the log", async () => {
    expect([...READ_ONLY_OPERATIONS].sort()).toEqual(Object.keys(PARAMS).sort());
    await call(user, "schema_draft", { document: SAMPLE_SLOT });
    await call(user, "write", {
      sv: 1,
      ops: [
        {
          intent: "insert",
          table: "household.expenses",
          set: { date: "2026-11-02", amount: 45, note: "lunch" },
        },
      ],
    });
    // A source to preview the deletion of, on a table no derived table reads (one that does is
    // refused in this version).
    await call(user, "write", {
      sv: 1,
      evidence: [{ kind: "user_message", text: "the shop took the kettle back" }],
      ops: [{ intent: "insert", table: "household.refunds", set: { note: "kettle" } }],
    });
    const listed = (await call(user, "sources", { mode: "search", q: "kettle back" }))[
      "sources"
    ] as { id: string }[];
    const params = (operation: string) =>
      operation === "deletion_preview"
        ? { ...PARAMS[operation], sources: [listed[0]?.id] }
        : PARAMS[operation];
    const end = async () => (await call(user, "log.end", {}))["seq"];
    const before = await end();
    expect(before).toEqual(expect.any(Number));
    for (const operation of READ_ONLY_OPERATIONS) {
      const r = await call(user, operation, params(operation));
      expect([operation, r["refused"]]).toEqual([operation, undefined]);
      expect([operation, await end()]).toEqual([operation, before]);
    }
  });
});

// The providers of linked tables, carried by the served tenant (02-architecture §4 «外部只读表的
// 提供方»): schema_draft hands a linked table's target to the provider to resolve before anything
// is written, and the channel operations ask it.
describe("a served tenant's provider of linked tables", () => {
  it("schema_draft resolves a linked table's target with it; channels.list asks it", async () => {
    const asked: string[] = [];
    const provider = {
      resolve: async ({ target }: { target: string }) => {
        asked.push(`resolve ${target}`);
        return { outcome: "not_found" as const };
      },
      read: async () => ({ outcome: "unsupported" as const }),
      catalog: async () => ({ outcome: "unsupported" as const }),
      channels: async () => {
        asked.push("channels");
        return { outcome: "channels" as const, channels: [] };
      },
      channelTables: async () => ({ outcome: "unsupported" as const }),
    };
    const served = {
      ...localServedTenant(t, credentials),
      linked: linkedProviders({ channels: provider }),
    };
    const run = async (operation: Operation, body: unknown) => {
      try {
        return (await runOperation({
          tenant: served,
          cursors,
          operation,
          call: kernelCall({
            principal: user,
            tenant: t,
            operation,
            body,
            now: NOW,
            windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
            cursors,
          }),
          warn: () => {},
        })) as Record<string, unknown>;
      } catch (e) {
        if (e instanceof ContractError) return { refused: e.code, ...e.detail };
        throw e;
      }
    };
    const r = await run("schema_draft", {
      document: {
        slot: "nights",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "sleep",
            kind: "linked",
            description: "nights",
            link: { provider: "channels", target: "sleep-v1" },
          },
        ],
      },
    });
    expect(asked).toEqual(["resolve sleep-v1"]);
    expect(r).toMatchObject({
      refused: "validation_failed",
      details: [{ path: "tables/0/link/target", code: "link_target_not_found" }],
    });
    expect(await run("channels.list", {})).toEqual({ channels: [] });
    expect(asked).toEqual(["resolve sleep-v1", "channels"]);
    // A provider by a name it does not configure: the caller's to put right, with the names.
    const wrong = await run("schema_draft", {
      document: {
        slot: "nights",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "sleep",
            kind: "linked",
            description: "nights",
            link: { provider: "withings", target: "sleep-v1" },
          },
        ],
      },
    });
    expect(wrong).toMatchObject({
      refused: "validation_failed",
      reason: "schema",
      details: [
        { path: "tables/0/link/provider", code: "link_provider_unknown", providers: ["channels"] },
      ],
    });
    expect(asked).toEqual(["resolve sleep-v1", "channels"]);
  });
});

// catalog of a linked table whose provider is at fault (04-contract «Reading linked tables»): answered all the
// same, the facts unavailable, the problem in the service log.
describe("catalog with a provider at fault", () => {
  it(
    "answers, the linked table's facts unavailable; the service log names linked_problem",
    async () => {
      const provider = {
        resolve: async () => ({
          outcome: "resolved" as const,
          resolution: {
            fields: [
              { name: "start_at", type: "zoned_datetime" as const, description: "when it began" },
              { name: "minutes", type: "integer" as const, description: "how long" },
            ],
            time: { type: "event" as const, field: "start_at" },
            structure_version: "1",
          },
        }),
        read: async () => ({ outcome: "unsupported" as const }),
        catalog: async () => ({ outcome: "key_refused" as const }),
        channels: async () => ({ outcome: "unsupported" as const }),
        channelTables: async () => ({ outcome: "unsupported" as const }),
      };
      const served = {
        ...localServedTenant(t, credentials),
        linked: linkedProviders({ channels: provider }),
      };
      const seen: [string, Readonly<Record<string, string>>][] = [];
      const run = async (operation: Operation, body: unknown) =>
        (await runOperation({
          tenant: served,
          cursors,
          operation,
          call: kernelCall({
            principal: user,
            tenant: t,
            operation,
            body,
            now: NOW,
            windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
            cursors,
          }),
          warn: (event, fields) => seen.push([event, fields]),
        })) as Record<string, unknown>;
      await run("schema_draft", {
        document: {
          slot: "sleep_log",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "notes",
              kind: "base",
              description: "a note",
              time: { type: "none" },
              fields: [{ name: "text", type: "text", description: "the note" }],
            },
            {
              name: "nights",
              kind: "linked",
              description: "nights",
              link: { provider: "channels", target: "sleep-v1" },
            },
          ],
        },
      });
      const r = await run("catalog", { level: "table", tables: ["sleep_log.nights"] });
      expect((r["tables"] as Record<string, unknown>[])[0]).toMatchObject({
        kind: "linked",
        link: { provider: "channels", facts: { unavailable: true } },
      });
      expect(seen).toEqual([["linked_catalog", { linked_problem: "key_refused" }]]);
    },
    T,
  );
});

// The deployment's key refused by the provider (02 «The HTTP interface in detail»): the provider over HTTP answers
// 401 or 403 to every call. Each operation that asks it is `internal` with an incident, the line
// in the service log names the problem (`key_refused`), and the key is in neither.
describe("a key the provider refuses", () => {
  const KEY = "deployment-key-not-to-be-seen-3f9c";
  it.each([401, 403])(
    "HTTP %i: channels.list, channels.tables, schema_draft are internal, the key nowhere",
    async (status) => {
      const server = createServer((_req, res) => {
        res.writeHead(status).end();
      });
      await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
      try {
        const provider = new HttpLinkedProvider({
          url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          key: KEY,
        });
        const served = {
          ...localServedTenant(t, credentials),
          linked: linkedProviders({ channels: provider }),
        };
        const seen: [string, Readonly<Record<string, string>>][] = [];
        const run = async (operation: Operation, body: unknown) => {
          try {
            return (await runOperation({
              tenant: served,
              cursors,
              operation,
              call: kernelCall({
                principal: user,
                tenant: t,
                operation,
                body,
                now: NOW,
                windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
                cursors,
              }),
              warn: (event, fields) => seen.push([event, fields]),
            })) as Record<string, unknown>;
          } catch (e) {
            if (e instanceof ContractError) return { refused: e.code, ...e.detail };
            throw e;
          }
        };
        const answers = [
          await run("channels.list", {}),
          await run("channels.tables", { channel: "ch_watch" }),
          await run("schema_draft", {
            document: {
              slot: "nights",
              base_version: null,
              timezone: "UTC",
              tables: [
                {
                  name: "sleep",
                  kind: "linked",
                  description: "nights",
                  link: { provider: "channels", target: "sleep-v1" },
                },
              ],
            },
          }),
        ];
        // The channel calls are not read-only operations, so not among those whose outcome is told;
        // the draft committed nothing before the provider refused it: it changed nothing
        // (04-contract «Outer errors», `not_applied`).
        const [list, tables, draft] = answers;
        for (const a of [list, tables])
          expect(a).toEqual({ refused: "internal", incident: expect.any(String) });
        expect(draft).toEqual({
          refused: "internal",
          incident: expect.any(String),
          reason: "not_applied",
        });
        expect(seen).toEqual(
          answers.map((a) => [
            "internal",
            expect.objectContaining({
              incident: (a as Record<string, unknown>)["incident"],
              linked_problem: "key_refused",
            }),
          ]),
        );
        expect(JSON.stringify([answers, seen])).not.toContain(KEY.slice(0, 12));
      } finally {
        server.closeAllConnections();
        await new Promise((ok) => server.close(ok));
      }
    },
    T,
  );
});

// A table not there (42P01), as a read on one process meets a slot's table another removed (02
// §7 «A read that meets a table another connection dropped»): only a read-only operation is done again, and only for a slot's
// physical table; a write is answered busy and not done again; any other table not there is a
// defect, internal, its relation named. The store refuses every statement so.
describe("a table not there", () => {
  const notThere = (relation: string): LocalTenant =>
    refusing("42P01", `relation "${relation}" does not exist`);
  const refusing = (sqlState: string, message: string): LocalTenant => {
    const refuse = (): never => {
      throw Object.assign(new Error(message), { sqlState });
    };
    const wrap = <T>(
      go: (fn: (tx: never) => Promise<T>) => Promise<T>,
      fn: (tx: never) => Promise<T>,
    ) => go(() => fn({ query: refuse, exec: refuse } as never));
    return {
      ...t,
      store: Object.assign(Object.create(t.store) as typeof t.store, {
        read: <T>(fn: (tx: never) => Promise<T>) => wrap((f) => t.store.read(f as never), fn),
        write: <T>(fn: (tx: never) => Promise<T>) => wrap((f) => t.store.write(f as never), fn),
      }),
    };
  };
  const run = (
    tenant: LocalTenant,
    operation: "catalog" | "write" | "slots.remove",
    body: object,
    retryOnLost = true,
  ) => {
    const seen: [string, Readonly<Record<string, string>>][] = [];
    const outcome = runOperation({
      tenant: { ...localServedTenant(tenant, credentials), retryOnLost },
      cursors,
      operation,
      call: kernelCall({
        principal: user,
        tenant,
        operation,
        body,
        now: NOW,
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        cursors,
      }),
      warn: (event, fields) => seen.push([event, fields]),
    }).then(
      () => "answered",
      (e: unknown) =>
        e instanceof RetryOnLostConnection
          ? "done again"
          : e instanceof ContractError
            ? { refused: e.code, ...e.detail }
            : { thrown: String(e) },
    );
    return outcome.then((o) => ({ o, seen }));
  };

  it("a slot's table: a read is done again; a write is not, answered busy", async () => {
    for (const relation of ["t_t1_v1", "t_t1_v1__ver", "d_t3_v2"]) {
      const read = await run(notThere(relation), "catalog", {});
      expect(read.o).toBe("done again");
      expect(read.seen).toEqual([["tenant_table_gone", { tenant: t.tenant }]]);
    }
    const write = await run(notThere("t_t1_v1"), "write", {
      sv: 1,
      ops: [{ table: "home.expenses", intent: "insert", set: { note: "tea" } }],
    });
    expect(write.o).toMatchObject({ refused: "unavailable", reason: "busy", retry_after: 1 });
    expect(write.seen).toEqual([["tenant_table_gone", { tenant: t.tenant, relation: "t_t1_v1" }]]);
    const removal = await run(notThere("t_t1_v1"), "slots.remove", { slot_id: "sl_x" });
    expect(removal.o).not.toBe("done again");
  });

  // 02-architecture §7 «Dropping a table and a read can deadlock».
  it("a deadlock: a read is done again, once; a write is not; each answered busy", async () => {
    const ended = refusing("40P01", "deadlock detected");
    const read = await run(ended, "catalog", {});
    expect(read.o).toBe("done again");
    const busy = { refused: "unavailable", reason: "busy", retry_after: 1 };
    const second = await run(ended, "catalog", {}, false);
    expect(second.o).toMatchObject(busy);
    const write = await run(ended, "write", {
      sv: 1,
      ops: [{ table: "home.expenses", intent: "insert", set: { note: "tea" } }],
    });
    expect(write.o).toMatchObject(busy);
    for (const r of [read, second, write])
      expect(r.seen).toEqual([["deadlock", { tenant: t.tenant }]]);
  });

  it("another table: not done again, internal, the relation named", async () => {
    const read = await run(notThere("meta"), "catalog", {});
    expect(read.o).toMatchObject({ refused: "internal" });
    expect(read.seen).toEqual([
      ["internal", expect.objectContaining({ relation: "meta", incident: expect.any(String) })],
    ]);
  });
});

describe("a deletion's preview and receipt, in the local mode and the server mode", () => {
  it("local_deferred and deferred_to_next_start only in the local mode", async () => {
    const document = {
      slot: "Trips",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "rides",
          kind: "base",
          description: "one row per ride",
          time: { type: "none" },
          fields: [{ name: "fare", type: "text", required: true, description: "what it cost" }],
        },
      ],
    };
    expect(await call(user, "schema_draft", { document })).not.toHaveProperty("refused");
    expect(
      await call(user, "write", {
        sv: 1,
        evidence: [{ kind: "user_message", text: "a ferry ride of 12 the user wants forgotten" }],
        ops: [{ intent: "insert", table: "Trips.rides", set: { fare: "12" } }],
      }),
    ).not.toHaveProperty("refused");
    const found = await call(user, "sources", { mode: "search", q: "ferry ride of 12" });
    const id = (found["sources"] as { id: string }[])[0]?.id as string;
    const local = await call(user, "deletion_preview", { kind: "privacy", sources: [id] });
    expect(local["local_deferred"]).toBe(true);
    const preview = await call(
      user,
      "deletion_preview",
      { kind: "privacy", sources: [id] },
      { server: true },
    );
    expect(preview).not.toHaveProperty("local_deferred");
    const again = await call(
      user,
      "deletion_preview",
      { confirm: preview["confirm"] as string },
      { server: true },
    );
    expect(again).not.toHaveProperty("local_deferred");
    const receipt = await call(
      user,
      "delete",
      { confirm: preview["confirm"] as string },
      { server: true },
    );
    expect(receipt).not.toHaveProperty("local_deferred");
    expect(receipt["states"]).toEqual([
      {
        place: "store",
        state: "logically_deleted",
        since: NOW,
        due: new Date(Date.parse(NOW) + 86_400_000).toISOString(),
      },
      { place: "backups", state: "retained", since: NOW, managed: false },
    ]);
  });
});

describe("a deletion preview reaching a derived table, by a connection that may only read", () => {
  it("is answered with what the derived values become; confirming it is not this connection's", async () => {
    const document = {
      slot: "Diary",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "meals",
          kind: "base",
          description: "one row per meal",
          time: { type: "event", field: "date" },
          fields: [
            { name: "date", type: "date", required: true, description: "the day" },
            { name: "kcal", type: "integer", required: true, description: "energy" },
          ],
        },
        {
          name: "daily",
          kind: "derived",
          description: "energy per day",
          rule: {
            sql: "SELECT date, sum(kcal) AS total FROM meals GROUP BY date",
            time_dependency: "bucketed",
          },
          fields: [
            { name: "date", description: "the day" },
            { name: "total", description: "energy that day" },
          ],
        },
      ],
    };
    expect(await call(user, "schema_draft", { document })).not.toHaveProperty("refused");
    for (const [kcal, said] of [
      [500, "a breakfast of 500 the user wants forgotten"],
      [700, "a lunch of 700"],
    ] as const) {
      expect(
        await call(user, "write", {
          sv: 1,
          evidence: [{ kind: "user_message", text: said }],
          ops: [{ intent: "insert", table: "Diary.meals", set: { date: "2026-11-01", kcal } }],
        }),
      ).not.toHaveProperty("refused");
    }
    const found = await call(user, "sources", { mode: "search", q: "breakfast of 500" });
    const id = (found["sources"] as { id: string }[])[0]?.id as string;
    const issued = await call(user, "connections.issue", {
      name: "reader",
      scopes: ["saveslot.read"],
    });
    const reader = await principal(issued["token"] as string);
    // A write transaction under the preview (its trial, rolled back) asks no more than a read.
    const preview = await call(reader, "deletion_preview", { kind: "privacy", sources: [id] });
    expect(preview).not.toHaveProperty("refused");
    expect(preview["totals"]).toEqual({ sources: 1, rows: 1, derived: 1 });
    expect(await call(reader, "delete", { confirm: preview["confirm"] as string })).toMatchObject({
      refused: "insufficient_scope",
    });
  });
});

// A whole slot's deletion (04-contract «deletion_preview», «delete», kind slot) through the service.
describe("a whole slot's deletion through the service", () => {
  it("previewed by slot_id with saveslot.delete, confirmed by the user only, outdated by an event in the slot", async () => {
    const document = {
      slot: "Shed",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "tools",
          kind: "base",
          description: "one row per tool",
          time: { type: "none" },
          fields: [{ name: "name", type: "text", required: true, description: "what it is" }],
        },
      ],
    };
    const open = {};
    expect(await call(user, "schema_draft", { document })).not.toHaveProperty("refused");
    const id = await t.store.read(
      async (tx) =>
        (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'Shed'")).rows[0]
          ?.id as string,
    );
    const add = (name: string) =>
      call(user, "write", {
        sv: 1,
        ops: [{ intent: "insert", table: "Shed.tools", set: { name } }],
      });
    expect(await add("rake")).not.toHaveProperty("refused");
    // By name: told to resolve it to its ID first.
    for (const body of [
      { kind: "slot", slot: "Shed" },
      { kind: "slot", slot_id: "Shed" },
    ]) {
      expect(await call(user, "deletion_preview", body, open)).toMatchObject({
        refused: "invalid_argument",
        reason: "malformed",
        param: "slot_id",
      });
    }
    const reader = await principal(
      (await call(user, "connections.issue", { name: "shed reader", scopes: ["saveslot.read"] }))[
        "token"
      ] as string,
    );
    expect(await call(reader, "deletion_preview", { kind: "slot", slot_id: id }, open)).toEqual({
      refused: "insufficient_scope",
      required_scope: "saveslot.delete",
    });
    const agent = await principal(
      (
        await call(user, "connections.issue", {
          name: "shed agent",
          scopes: ["saveslot.read", "saveslot.delete"],
        })
      )["token"] as string,
    );
    const theirs = await call(agent, "deletion_preview", { kind: "slot", slot_id: id }, open);
    expect(theirs).toMatchObject({
      kind: "slot",
      slot: { slot_id: id, name: "Shed", sv: 1 },
      totals: { tables: 1, rows: 1, sources: 1 },
      scoped_connections_total: 0,
      local_deferred: true,
    });
    expect(theirs).not.toHaveProperty("scoped_connections");
    expect(theirs["confirm"]).toMatch(/^dc_/);
    // A handle does not stand for the scope: the preview given again by it needs it too.
    const byHandle = (who: typeof reader, confirm: unknown) =>
      call(who, "deletion_preview", { confirm }, open);
    expect(await byHandle(reader, theirs["confirm"])).toEqual({
      refused: "insufficient_scope",
      required_scope: "saveslot.delete",
    });
    expect(await byHandle(agent, theirs["confirm"])).toMatchObject({
      kind: "slot",
      confirm: theirs["confirm"],
    });
    expect(await call(agent, "delete", { confirm: theirs["confirm"] }, open)).toEqual({
      refused: "insufficient_scope",
      required_scope: "user_session",
    });
    const mine = await call(user, "deletion_preview", { kind: "slot", slot_id: id }, open);
    expect(mine["scoped_connections"]).toEqual([]);
    expect(await add("hoe")).not.toHaveProperty("refused");
    // Nor a new handle for an outdated one, without the scope.
    expect(await byHandle(reader, mine["confirm"])).toEqual({
      refused: "insufficient_scope",
      required_scope: "saveslot.delete",
    });
    const outdated = await call(user, "delete", { confirm: mine["confirm"] }, open);
    expect(outdated).toMatchObject({
      refused: "preview_outdated",
      preview: { kind: "slot", totals: { tables: 1, rows: 2, sources: 2 } },
    });
    expect(outdated["confirm"]).toMatch(/^dc_/);
    expect(outdated["confirm"]).not.toBe(mine["confirm"]);
    expect(outdated).not.toHaveProperty("binding");
    const receipt = await call(user, "delete", { confirm: outdated["confirm"] }, open);
    expect(receipt).toMatchObject({
      kind: "slot",
      slot: { slot_id: id, name: "Shed" },
      deletion: { cancel_with: { op: "slots.cancel_deletion" } },
      local_deferred: true,
    });
    expect(await call(user, "delete", { confirm: outdated["confirm"] }, open)).toMatchObject({
      replayed: true,
      seq: receipt["seq"],
    });
    expect(await call(user, "deletion_preview", { kind: "slot", slot_id: id }, open)).toEqual({
      refused: "not_found",
      reason: "slot",
    });
    // `immediate` is the whole slot's only.
    expect(
      await call(user, "delete", { confirm: outdated["confirm"], immediate: false }, open),
    ).toMatchObject({ refused: "invalid_argument", param: "immediate" });
    // Sent again by another caller than the user, the confirmed handle is one never given.
    expect(await call(agent, "delete", { confirm: outdated["confirm"] }, open)).toEqual({
      refused: "invalid_argument",
      reason: "malformed",
      param: "confirm",
    });
  });
});

// A whole slot's deletion is refused to the web viewer's session as an operation outside its set
// (13-web-viewer/02-sessions §3): by `kind`, by `immediate`, by a handle of one, before anything
// else of the request and before the idempotency record is looked up, so that the user session's
// confirmation under the same key is never replayed to it.
describe("a whole slot's deletion, by the web viewer's session", () => {
  it("is refused as an operation outside the set, the answer whole, a user session's key not replayed", async () => {
    // The spec's answer (02-sessions §3): insufficient_scope, required_scope user_session.
    expect(outsideWebSetWhole()).toEqual({
      code: "insufficient_scope",
      message: "a web session may not call this operation",
      detail: { required_scope: "user_session" },
    });
    const outside = { refused: { ...outsideWebSetWhole() } };
    const document = {
      slot: "Loft",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "crates",
          kind: "base",
          description: "one row per crate",
          time: { type: "none" },
          fields: [{ name: "label", type: "text", required: true, description: "its label" }],
        },
      ],
    };
    expect(await call(user, "schema_draft", { document })).not.toHaveProperty("refused");
    const id = await t.store.read(
      async (tx) =>
        (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'Loft'")).rows[0]
          ?.id as string,
    );
    const web = { web: true, whole: true };
    expect(await call(user, "deletion_preview", { kind: "slot", slot_id: id }, web)).toEqual(
      outside,
    );
    expect(await call(user, "delete", { confirm: "dc_x", immediate: true }, web)).toEqual(outside);
    const open = {};
    const opened = await call(user, "deletion_preview", { kind: "slot", slot_id: id }, open);
    expect(opened["confirm"]).toMatch(/^dc_/);
    const handle = opened["confirm"] as string;
    expect(await call(user, "deletion_preview", { confirm: handle }, { ...web, ...open })).toEqual(
      outside,
    );
    for (const body of [{ confirm: handle }, { confirm: handle, immediate: true }])
      expect(await call(user, "delete", body, { ...web, ...open })).toEqual(outside);
    // The user session confirms it under a key; sent again, replayed to it.
    const key = "loft-delete-1";
    const receipt = await call(
      user,
      "delete",
      { confirm: handle },
      { ...open, idempotencyKey: key },
    );
    expect(receipt).toMatchObject({ kind: "slot", slot: { slot_id: id } });
    expect(
      await call(user, "delete", { confirm: handle }, { ...open, idempotencyKey: key }),
    ).toMatchObject({ replayed: true, seq: receipt["seq"] });
    // Its status by its ID (GET …/deletions/{id}): the user session's; the web session is refused.
    const status = { id: (receipt["deletion"] as { id: string }).id };
    const byId = { onlyType: "deletion" };
    expect(await call(user, "pending", status, byId)).toMatchObject({ kind: "slot" });
    expect(await call(user, "pending", status, { ...web, ...byId })).toEqual(outside);
    // The web session, the same principal, the same request and key: refused, not replayed.
    expect(
      await call(user, "delete", { confirm: handle }, { ...web, ...open, idempotencyKey: key }),
    ).toEqual(outside);
  });

  it("a privacy deletion's preview is the web session's: answered", async () => {
    const r = await call(user, "deletion_preview", { kind: "privacy", sources: [] }, { web: true });
    expect(r).not.toEqual(expect.objectContaining({ refused: "insufficient_scope" }));
  });
});

// The receipt of a slot's creation, sent again once the slot is removed (09-event-format §5.4
// `slot.removed`): the first one as it was. The service adds nothing that came after the removal.
describe("a slot's creation sent again once the slot is removed", () => {
  it("is the first receipt, with no more in it than then", async () => {
    const document = {
      slot: "Gazebo",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "tools",
          kind: "base",
          description: "one row per tool",
          time: { type: "none" },
          fields: [{ name: "label", type: "text", description: "its label" }],
        },
      ],
    };
    const first = await call(user, "schema_draft", { document });
    expect(first).not.toHaveProperty("refused");
    expect(await call(user, "slots.remove", { slot_id: first["slot_id"] })).not.toHaveProperty(
      "refused",
    );
    expect(await call(user, "schema_draft", { document })).toEqual({ ...first, replayed: true });
  });
});

// Nothing falls back on a read for the web viewer's session (13-web-viewer/02-sessions §1): the
// user session's reads, under the same principal and task, are not its own.
describe("the web viewer's session falls back on no read", () => {
  it("a write without ver: as never read, though the user session read it; a read point named is answered as on /v1", async () => {
    const document = {
      slot: "Porch",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "chairs",
          kind: "base",
          description: "one row per chair",
          time: { type: "none" },
          fields: [{ name: "color", type: "text", description: "its color" }],
        },
      ],
    };
    expect(await call(user, "schema_draft", { document })).not.toHaveProperty("refused");
    const inserted = await call(user, "write", {
      sv: 1,
      ops: [{ intent: "insert", table: "Porch.chairs", set: { color: "red" } }],
    });
    const row = (inserted["ops"] as { target: { row: string } }[])[0]?.target.row as string;
    const task = "porch-review";
    expect(await call(user, "query", { table: "Porch.chairs" }, { task })).not.toHaveProperty(
      "refused",
    );
    // The web session's write without ver (were write in its set): read_first, no_read.
    const update = {
      sv: 1,
      ops: [{ intent: "update", table: "Porch.chairs", row, set: { color: "blue" } }],
    };
    expect(await call(user, "write", update, { task, web: true })).toMatchObject({
      refused: "read_first",
      reason: "no_read",
    });
    // Under another task: the user session is told of its read under the first (task_mismatch);
    // the web session is not looked up for one, no_read.
    expect(await call(user, "write", update, { task: "elsewhere" })).toMatchObject({
      refused: "read_first",
      reason: "task_mismatch",
    });
    expect(await call(user, "write", update, { task: "elsewhere", web: true })).toEqual({
      refused: "read_first",
      reason: "no_read",
      target: "row",
      ref: expect.anything(),
      param: expect.any(String),
    });
    // A read point the request names reads the read record on purpose, as on /v1: as_of by task,
    // and by the read's ID, answered for the web session as for the user session.
    const asOf = { table: "Porch.chairs", row, mode: "as_of", as_of: { task } };
    const mine = await call(user, "history", asOf, { task });
    expect(mine).not.toHaveProperty("refused");
    expect(await call(user, "history", asOf, { task, web: true })).toEqual(mine);
    const listed = (await call(user, "reads.list", { limit: 1 }, { web: true }))["reads"] as {
      read: string;
    }[];
    const byRead = { table: "Porch.chairs", row, mode: "as_of", as_of: { read: listed[0]?.read } };
    expect(await call(user, "history", byRead, { web: true })).not.toHaveProperty("refused");
    // The user session's own write falls back on its read.
    expect(await call(user, "write", update, { task })).not.toHaveProperty("refused");
  });
});

/** What an operation outside the web session's set is answered (service `outsideWebSet`), whole. */
function outsideWebSetWhole() {
  const e = outsideWebSet();
  return { code: e.code, message: e.message, detail: e.detail };
}
