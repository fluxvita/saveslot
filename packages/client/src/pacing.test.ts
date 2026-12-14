// How the client paces itself under load, against a stand-in server: a 429 or 503 with
// `Retry-After` sent again once it has passed, a few times at most; a request refused for an unknown
// name not sent again unchanged.

import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ContractCallError,
  createClient,
  DEFAULT_RETRIES,
  MAX_RETRY_WAIT_MS,
  REFUSED_FOR_MS,
  retryAfterMs,
  TransportError,
} from "./index.ts";

const TOKEN = `sls_${"a".repeat(43)}`;

interface Answer {
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}
interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

let dir: string;
let socketPath: string;
let server: Server;
/** The answers still to give, in order; past them, 200 `{}`. */
let answers: (Answer | "cut")[] = [];
let seen: Seen[] = [];
/** The waits the client asked for. */
let waits: number[] = [];
const sleep = async (ms: number) => {
  waits.push(ms);
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "saveslot-client-pacing-"));
  socketPath = join(dir, "s.sock");
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      });
      const a = answers.shift() ?? { status: 200, body: {} };
      if (a === "cut") {
        req.socket.destroy();
        return;
      }
      res.writeHead(a.status, { "content-type": "application/json", ...a.headers });
      res.end(JSON.stringify(a.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => {
  answers = [];
  seen = [];
  waits = [];
});

const limited = (retryAfter?: string): Answer => ({
  status: 429,
  ...(retryAfter !== undefined ? { headers: { "retry-after": retryAfter } } : {}),
  body: {
    error: {
      code: "rate_limited",
      message: "too many requests",
      reason: "quota",
      ...(retryAfter !== undefined ? { retry_after: Number(retryAfter) } : {}),
    },
  },
});
const unavailable = (retryAfter?: string): Answer => ({
  status: 503,
  ...(retryAfter !== undefined ? { headers: { "retry-after": retryAfter } } : {}),
  body: {
    error: {
      code: "unavailable",
      message: "not now",
      reason: retryAfter !== undefined ? "busy" : "linked_not_configured",
      ...(retryAfter !== undefined ? { retry_after: Number(retryAfter) } : {}),
    },
  },
});
const unknownTable = (name: string): Answer => ({
  status: 404,
  body: { error: { code: "unknown_table", message: `no table ${name}`, name, nearest: [] } },
});

async function thrown(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("did not throw");
}

describe("an answer that says to come back later", () => {
  it("429 with Retry-After: the same request again once it has passed", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    answers = [limited("2"), { status: 200, body: { rows: [] } }];
    const r = await client.query({
      table: "fitness.runs",
      idempotency_key: "k-1",
      task: "t-1",
    } as never);
    expect(r).toEqual({ rows: [] });
    expect(waits).toEqual([2000]);
    expect(seen).toHaveLength(2);
    const [a, b] = seen as [Seen, Seen];
    expect([b.method, b.url, b.body]).toEqual([a.method, a.url, a.body]);
    expect(b.headers["idempotency-key"]).toBe("k-1");
    expect(b.headers["x-task-id"]).toBe("t-1");
  });

  it("429 with Retry-After, waited out for real", async () => {
    const client = createClient({ socketPath, token: TOKEN });
    answers = [limited("1")];
    const t0 = performance.now();
    await client.logEnd();
    expect(performance.now() - t0).toBeGreaterThanOrEqual(950);
    expect(seen).toHaveLength(2);
  });

  it("a few times at most: past them the last answer is thrown", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    answers = Array.from({ length: DEFAULT_RETRIES + 1 }, () => limited("1"));
    const e = await thrown(client.logEnd());
    expect(e).toBeInstanceOf(ContractCallError);
    expect((e as ContractCallError).code).toBe("rate_limited");
    expect((e as ContractCallError).retryAfterMs).toBe(1000);
    expect(seen).toHaveLength(DEFAULT_RETRIES + 1);
    expect(waits).toEqual(Array.from({ length: DEFAULT_RETRIES }, () => 1000));
  });

  it("429 without Retry-After: a short backoff, doubled each try", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    answers = Array.from({ length: DEFAULT_RETRIES + 1 }, () => limited());
    expect(await thrown(client.logEnd())).toBeInstanceOf(ContractCallError);
    expect(waits).toEqual([500, 1000, 2000]);
    expect(seen).toHaveLength(DEFAULT_RETRIES + 1);
  });

  it("503 unavailable with Retry-After: again; without one: thrown at once", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    answers = [unavailable("1"), { status: 200, body: { end: 7 } }];
    expect(await client.logEnd()).toEqual({ end: 7 });
    expect(seen).toHaveLength(2);

    seen = [];
    waits = [];
    answers = [unavailable()];
    expect((await thrown(client.logEnd())) as ContractCallError).toMatchObject({
      code: "unavailable",
      status: 503,
    });
    expect(seen).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it("a Retry-After past the longest wait: thrown at once", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    answers = [limited(String(MAX_RETRY_WAIT_MS / 1000 + 1))];
    expect(await thrown(client.logEnd())).toBeInstanceOf(ContractCallError);
    expect(seen).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it("retries 0: each request sent once", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep, retries: 0 });
    answers = [limited("1")];
    expect(await thrown(client.logEnd())).toBeInstanceOf(ContractCallError);
    expect(seen).toHaveLength(1);
  });

  it("nothing else is sent again: another error, a cut connection", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    answers = [{ status: 500, body: { error: { code: "internal", message: "x" } } }];
    expect(await thrown(client.logEnd())).toBeInstanceOf(ContractCallError);
    answers = ["cut"];
    expect(await thrown(client.logEnd())).toBeInstanceOf(TransportError);
    expect(seen).toHaveLength(2);
    expect(waits).toEqual([]);
  });

  it("an export is sent again as well", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    answers = [
      limited("1"),
      { status: 403, body: { error: { code: "insufficient_scope", message: "x" } } },
    ];
    expect((await thrown(client.export())) as ContractCallError).toMatchObject({
      code: "insufficient_scope",
    });
    expect(seen.map((s) => s.url)).toEqual(["/v1/export", "/v1/export"]);
  });

  it("retries out of range: refused", () => {
    for (const retries of [-1, 1.5, 11]) {
      expect(() => createClient({ socketPath, token: TOKEN, retries })).toThrow(/retries/);
    }
  });

  it("Retry-After read as seconds or an HTTP date", () => {
    const now = Date.parse("Sun, 06 Nov 1994 08:49:37 GMT");
    expect(retryAfterMs("3", now)).toBe(3000);
    expect(retryAfterMs(" 0 ", now)).toBe(0);
    expect(retryAfterMs("Sun, 06 Nov 1994 08:49:42 GMT", now)).toBe(5000);
    expect(retryAfterMs("Sun, 06 Nov 1994 08:49:30 GMT", now)).toBe(0);
    for (const v of [undefined, "", "-1", "1.5", "soon", "1994-11-06T08:49:42Z", ["1"]]) {
      expect(retryAfterMs(v, now)).toBeUndefined();
    }
  });
});

describe("a request refused for an unknown name", () => {
  it("not sent again unchanged: the same refusal thrown at once", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    answers = [unknownTable("fitness.runz")];
    const first = (await thrown(client.query({ table: "fitness.runz" }))) as ContractCallError;
    expect(first.code).toBe("unknown_table");
    const again = (await thrown(client.query({ table: "fitness.runz" }))) as ContractCallError;
    expect(again).toBeInstanceOf(ContractCallError);
    expect([again.code, again.status, again.body]).toEqual([first.code, first.status, first.body]);
    expect(seen).toHaveLength(1);

    // Another request is sent; another client sends its own.
    await client.query({ table: "fitness.runs" });
    answers = [unknownTable("fitness.runz")];
    await thrown(createClient({ socketPath, token: TOKEN }).query({ table: "fitness.runz" }));
    expect(seen).toHaveLength(3);
  });

  it("unknown_field likewise; a task or idempotency key does not make it another request", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    const p = { table: "fitness.runs", fields: ["pace"] } as never;
    answers = [
      {
        status: 404,
        body: { error: { code: "unknown_field", message: "no field", name: "pace", nearest: [] } },
      },
    ];
    await thrown(client.query({ ...(p as object), task: "a" } as never));
    const e = await thrown(client.query({ ...(p as object), task: "b" } as never));
    expect((e as ContractCallError).code).toBe("unknown_field");
    expect(seen).toHaveLength(1);
  });

  it("sent again once this client changed a schema", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    answers = [unknownTable("fitness.laps")];
    await thrown(client.query({ table: "fitness.laps" }));
    await client.schemaDraft({ slot: "fitness" } as never);
    await client.query({ table: "fitness.laps" });
    expect(seen.map((s) => s.url)).toEqual(["/v1/query", "/v1/drafts", "/v1/query"]);
  });

  it("sent again once REFUSED_FOR_MS has passed: the name may be known another way", async () => {
    let t = 1_000;
    const client = createClient({ socketPath, token: TOKEN, sleep, now: () => t });
    answers = [unknownTable("fitness.laps")];
    await thrown(client.query({ table: "fitness.laps" }));
    t += REFUSED_FOR_MS - 1;
    await thrown(client.query({ table: "fitness.laps" }));
    expect(seen).toHaveLength(1);
    t += 1;
    await client.query({ table: "fitness.laps" });
    expect(seen).toHaveLength(2);
    // Answered this time, so nothing is remembered: sent again at once.
    await client.query({ table: "fitness.laps" });
    expect(seen).toHaveLength(3);
  });

  it("other refusals are sent again", async () => {
    const client = createClient({ socketPath, token: TOKEN, sleep });
    const notFound = { status: 404, body: { error: { code: "not_found", message: "x" } } };
    answers = [notFound, notFound];
    await thrown(client.pending({ id: "pi_0123456789ABCDEF" }));
    await thrown(client.pending({ id: "pi_0123456789ABCDEF" }));
    expect(seen).toHaveLength(2);
  });
});
