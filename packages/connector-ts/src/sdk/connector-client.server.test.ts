// The SDK against a service in server mode, over HTTP as it runs behind its TLS proxy, with the
// runtime's own `fetch` and static tokens as `saveslot connect http` issues them: `init` creates
// the slot and `write` inserts; a credential limited to that slot (`--slots`, 06-cli §3.2) finds
// it, writes and adds an optional field, and neither creates a slot nor sees another.

import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type RunningServer, runServer } from "../../../daemon/src/run-server.ts";
import { testRoot } from "../../../daemon/src/test-root.fixture.ts";
import {
  addLocalUser,
  CursorKeys,
  initControlPlane,
  initLocalAccounts,
  initOAuthTables,
  type ServerControlPlane,
  writeUserSession,
} from "../../../service/src/index.ts";
import { useScryptForTests } from "../../../service/src/local-home.fixture.ts";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import {
  ConnectorClient,
  ConnectorPlatform,
  type SchemaBuilder,
  SlotRecord,
  type TableDefinition,
} from "../index.ts";

const T = 120_000;
const CELL = "main";
const tmp = testRoot("saveslot-connector-server-", T);
let server: RunningServer;
let session = "";

beforeAll(async () => {
  useScryptForTests({ N: 2 ** 10, r: 8, p: 1 });
  const store = tmp.track(
    "the control database",
    await testBackend().open({ kind: "pglite", dir: join(tmp.root, "control") }, { create: true }),
  );
  const control = await initControlPlane(store);
  await initOAuthTables(store);
  const accounts = await initLocalAccounts(store);
  const backend = {
    open: async (ref: { database?: string }, opts: unknown) =>
      tmp.track(
        `the tenant database ${ref.database}`,
        await testBackend().open(
          { kind: "pglite", dir: join(tmp.root, "tenants", ref.database as string) },
          opts as never,
        ),
      ),
  } as never;
  const handleKeyFile = join(tmp.root, "handle-key");
  await CursorKeys.createFile(handleKeyFile);
  const { user } = await addLocalUser(accounts, {
    control: control as ServerControlPlane,
    backend,
    name: "robin",
    password: "correct horse battery",
    cell: CELL,
    cells: new Set([CELL]),
    now: new Date().toISOString(),
  });
  session = await store.write((tx) =>
    writeUserSession(tx, user, { expiresAt: "2099-01-01T00:00:00.000Z" }),
  );
  server = tmp.track(
    "the server",
    await runServer({
      config: {
        control: { cell: { host: "unused", user: "unused" }, database: "unused" },
        cell: { host: "unused", user: "unused" },
        cellName: CELL,
        publicUrl: "http://127.0.0.1:8080",
        handleKeyFile,
        listen: { host: "127.0.0.1", port: 0 },
        trustedProxies: ["127.0.0.1"],
        allowedOrigins: [],
        shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
        tenants: { maxOpen: 50, idleSeconds: 300 },
        residueRewriteLimitMb: 64,
      },
      version: "0.0.0-test",
      openControl: async () => ({
        read: store.read.bind(store),
        write: store.write.bind(store),
        close: async () => {},
        onLost: () => {},
      }),
      backend,
    }),
  );
}, T);
afterAll(async () => {
  useScryptForTests(undefined);
  await server?.close();
}, T);
beforeEach(() => ConnectorClient.reset());

const NOTES: TableDefinition = {
  name: "notes",
  description: "A note",
  time: { type: "none" },
  fields: [{ name: "text", type: "text", description: "The note" }],
};
class Note extends SlotRecord {
  table() {
    return "notes";
  }
  fields() {
    return { text: "tea" };
  }
}

const baseUrl = () => `http://${server.address.host}:${server.address.port}`;

/** A static token, as `saveslot connect http` gets one with the user's session. */
async function issue(name: string, slots?: string[]): Promise<string> {
  const r = await fetch(`${baseUrl()}/v1/connections`, {
    method: "POST",
    headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
    body: JSON.stringify({ name, ...(slots === undefined ? {} : { slots }) }),
  });
  expect(r.status).toBe(200);
  return ((await r.json()) as { token: string }).token;
}

/** The SDK as a connector sets it up on a server: no `setFetch`. */
function connector(credential: string, slot: string, tables = [NOTES]): ConnectorClient {
  ConnectorClient.reset();
  return ConnectorClient.builder()
    .setManifest({
      id: "com.example.notes",
      name: "Notes",
      description: "Notes from an app.",
      logo: "https://example.com/notes.png",
      version: "1.0.0",
      publisher: "Example",
      platforms: [ConnectorPlatform.Cloud],
    })
    .setCredential(credential)
    .setBaseUrl(baseUrl())
    .setRetries(0)
    .setProvider({
      defineSchema(schema: SchemaBuilder) {
        schema.addSlot(slot, "Asia/Shanghai");
        for (const t of tables) schema.addTable(t);
        return schema;
      },
    })
    .build();
}

describe("ConnectorClient against a service in server mode", () => {
  it(
    "a credential of every slot creates the slot and writes; a retry under its key is replayed",
    async () => {
      const sdk = connector(await issue("notes connector"), "notebook");
      expect(await sdk.init()).toEqual({ pending: null });
      expect(await sdk.write([new Note(), new Note()], { key: "run-1" })).toMatchObject({
        records: 2,
        created: 2,
      });
      expect(await sdk.write([new Note(), new Note()], { key: "run-1" })).toMatchObject({
        created: 0,
        replayed: 2,
      });
    },
    T,
  );

  it(
    "a credential limited to one slot writes to it and adds a field; it creates none, and another slot is not there for it",
    async () => {
      const all = await issue("setup");
      await connector(all, "diary").init();
      await connector(all, "private").init();
      const limited = await issue("diary connector", ["diary"]);
      const mood = { name: "mood", type: "text", description: "The mood" } as const;
      const sdk = connector(limited, "diary", [{ ...NOTES, fields: [...NOTES.fields, mood] }]);
      expect(await sdk.init()).toEqual({ pending: null });
      expect(await sdk.write([new Note()])).toMatchObject({ records: 1, created: 1 });
      // A slot it may not see is as one that does not exist: `init` tries to create it.
      for (const slot of ["another", "private"])
        await expect(connector(limited, slot).init()).rejects.toMatchObject({
          code: "insufficient_scope",
          details: { required_scope: "all_slots" },
        });
    },
    T,
  );
});
