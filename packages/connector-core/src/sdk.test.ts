// The connector SDK (connector-ts) reaching connector-core by its base URL and credential alone,
// as a connector built for the service does: every call it makes is one connector-core answers.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ConnectorClient,
  type ConnectorManifest,
  ConnectorPlatform,
  SaveslotError,
  type SchemaBuilder,
  SlotRecord,
} from "../../connector-ts/src/index.ts";
import type { ConnectorCore } from "./index.ts";
import { newCore } from "./testing/core.fixture.ts";

const manifest: ConnectorManifest = {
  id: "com.example.health",
  name: "Health",
  description: "Records of a phone's health store.",
  logo: "https://example.com/health.png",
  version: "1.0.0",
  publisher: "Example",
  platforms: [ConnectorPlatform.Android],
  packages: { android: "com.example.health" },
};

const provider = {
  defineSchema: (schema: SchemaBuilder) =>
    schema.addSlot("health", "Asia/Shanghai").addTable({
      name: "sleep",
      description: "One night's sleep",
      time: { type: "event", field: "started_at" },
      externalKey: ["record_id"],
      fields: [
        { name: "record_id", type: "text", required: true, description: "The store's ID" },
        { name: "started_at", type: "zoned_datetime", required: true, description: "When" },
        { name: "minutes", type: "integer", description: "How long" },
      ],
    }),
};

class Night extends SlotRecord {
  readonly #v: Record<string, unknown>;
  constructor(v: Record<string, unknown>) {
    super();
    this.#v = v;
  }
  table() {
    return "sleep";
  }
  fields() {
    return this.#v;
  }
}

const night = (id: string, minutes: number) =>
  new Night({ record_id: id, started_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]", minutes });

let core: ConnectorCore;
/** Every request the SDK sent, as `METHOD path status`. */
const calls: string[] = [];

function sdk(credential: string): ConnectorClient {
  ConnectorClient.reset();
  return ConnectorClient.builder()
    .setManifest(manifest)
    .setCredential(credential)
    .setBaseUrl("http://host.local/connector/")
    .setFetch(async (input, init) => {
      const request = new Request(input, init);
      const response = await core.handle(request);
      calls.push(`${request.method} ${new URL(request.url).pathname} ${response.status}`);
      return response;
    })
    .setRetries(3)
    .setProvider(provider)
    .build();
}

beforeEach(async () => {
  ({ core } = await newCore());
  calls.length = 0;
});
afterEach(() => ConnectorClient.reset());

const connect = (installation = "inst_pixel") =>
  core.connect({ account: "acc_ada", source: "health-connect", installation, label: "Pixel" });

describe("the connector SDK against connector-core", () => {
  it("creates its layout on init, and finds it on a second device", async () => {
    const { token } = await connect();
    await sdk(token).init();
    expect(calls).toEqual([
      "GET /connector/v1/slots/health 404",
      "POST /connector/v1/drafts 200",
      "GET /connector/v1/slots/health 200",
      "GET /connector/v1/slots/health/tables 200",
    ]);
    calls.length = 0;
    const { token: tablet } = await connect("inst_tablet");
    await sdk(tablet).init();
    expect(calls).toEqual([
      "GET /connector/v1/slots/health 200",
      "GET /connector/v1/slots/health 200",
      "GET /connector/v1/slots/health/tables 200",
    ]);
    expect((await core.sources("acc_ada"))[0]?.layouts).toEqual([
      {
        slot: "health",
        tables: [expect.objectContaining({ name: "sleep" })],
        counts: { sleep: { records: 0, deleted: 0 } },
      },
    ]);
  });

  it("writes, counts what changed, and revokes", async () => {
    const { token } = await connect();
    const client = sdk(token);
    await client.init();
    expect(await client.write([night("n1", 420), night("n2", 380)])).toMatchObject({
      records: 2,
      created: 2,
      updated: 0,
      unchanged: 0,
    });
    expect(await client.write([night("n1", 421), night("n2", 380)])).toMatchObject({
      created: 0,
      updated: 1,
      unchanged: 1,
    });
    expect(await client.revoke([night("n1", 0), night("n7", 0)])).toEqual({
      records: 2,
      revoked: 1,
      absent: 1,
      replayed: 0,
    });
    expect((await core.sources("acc_ada"))[0]?.records).toBe(1);
  });

  it("replays a write sent again under its key, and refuses the key with other records", async () => {
    const { token } = await connect();
    const client = sdk(token);
    await client.init();
    await client.write([night("n1", 420)], { key: "sync-2026-12-01" });
    expect(await client.write([night("n1", 420)], { key: "sync-2026-12-01" })).toMatchObject({
      replayed: 1,
      created: 0,
    });
    const err = await client
      .write([night("n1", 1)], { key: "sync-2026-12-01" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SaveslotError);
    expect(err).toMatchObject({ code: "key_reused", status: 400 });
    expect(await client.revoke([night("n1", 0)], { key: "rv" })).toMatchObject({ revoked: 1 });
    expect(await client.revoke([night("n1", 0)], { key: "rv" })).toMatchObject({ replayed: 1 });
  });

  it("surfaces a refused field as the gateway's validation error", async () => {
    const { token } = await connect();
    const client = sdk(token);
    await client.init();
    const err = await client
      .write([new Night({ record_id: "n1", minutes: 1, steps: 4 })])
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "validation_failed", status: 422, records: [0] });
  });

  it("gets 401 unauthenticated for a disconnected credential, once, without trying again", async () => {
    const { token, connection } = await connect();
    const client = sdk(token);
    await client.init();
    await core.disconnect("acc_ada", connection.id);
    calls.length = 0;
    const err = await client.write([night("n1", 420)]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SaveslotError);
    expect(err).toMatchObject({ code: "unauthenticated", status: 401 });
    expect(calls).toEqual(["POST /connector/v1/writes 401"]);
    expect(JSON.stringify(err)).not.toContain(token);
    expect(String((err as Error).message)).not.toContain(token);
  });

  it("gets 401 unauthenticated on init with a credential nobody was given, once", async () => {
    await connect();
    const err = await sdk("cc_never_issued")
      .init()
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SaveslotError);
    expect(err).toMatchObject({ code: "unauthenticated", status: 401 });
    expect(calls).toEqual(["GET /connector/v1/slots/health 401"]);
  });
});
