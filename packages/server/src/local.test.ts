// listenLocal: GET /health is the one route (06-cli §8.1); everything else is 404 with no body; the
// socket file is 0600.

import { once } from "node:events";
import { mkdtempSync, readFile, rmSync, statSync } from "node:fs";
import { Agent, request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type LocalListener, listenLocal } from "./local.ts";

const dir = mkdtempSync(join(tmpdir(), "saveslot-server-"));
const socketPath = join(dir, "s.sock");
let listener: LocalListener;

function call(
  method: string,
  path: string,
): Promise<{ status: number; body: string; type?: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method, path }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => {
        body += c;
      });
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          body,
          ...(res.headers["content-type"] !== undefined
            ? { type: res.headers["content-type"] }
            : {}),
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

beforeAll(async () => {
  listener = await listenLocal({
    socketPath,
    health: () => ({
      state: "ready",
      version: "1.2.3",
      pid: 42,
      since: "2026-11-14T00:00:00.000Z",
    }),
  });
});

afterAll(async () => {
  await listener.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("the local listener", () => {
  it("answers GET /health with the health body, as JSON", async () => {
    const r = await call("GET", "/health");
    expect(r.status).toBe(200);
    expect(r.type).toBe("application/json");
    expect(JSON.parse(r.body)).toEqual({
      state: "ready",
      version: "1.2.3",
      pid: 42,
      since: "2026-11-14T00:00:00.000Z",
    });
    expect((await call("GET", "/health?x=1")).status).toBe(200);
  });

  it.each([
    ["GET", "/"],
    ["GET", "/health/"],
    ["GET", "/Health"],
    ["GET", "/v1/catalog"],
    ["GET", "/mcp"],
    ["POST", "/health"],
    ["HEAD", "/v1/catalog"],
  ])("answers %s %s with 404 and no body", async (method, path) => {
    const r = await call(method, path);
    expect(r).toEqual({ status: 404, body: "" });
  });

  it("makes the socket file 0600", () => {
    expect(statSync(socketPath).mode & 0o777).toBe(0o600);
  });
});

describe("the local listener, its service not ready (04-contract «unavailable»)", () => {
  const at = join(dir, "n.sock");
  function get(path: string): Promise<{ status: number; body: string; retryAfter?: string }> {
    return new Promise((resolve, reject) => {
      const req = request({ socketPath: at, method: "GET", path }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => {
          body += c;
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body,
            ...(res.headers["retry-after"] !== undefined
              ? { retryAfter: String(res.headers["retry-after"]) }
              : {}),
          }),
        );
      });
      req.on("error", reject);
      req.end();
    });
  }
  it.each([
    [{ reason: "stopping", retryAfter: 1 } as const, "stopping", "1"],
    [{ reason: "stopping" } as const, "stopping", undefined],
    [{ reason: "starting" } as const, "starting", undefined],
    [undefined, "starting", undefined],
  ])("%j: 503 unavailable with reason %s", async (why, reason, retryAfter) => {
    const l = await listenLocal({
      socketPath: at,
      health: () => ({
        state: "starting",
        version: "1.2.3",
        pid: 42,
        since: "2026-11-14T00:00:00.000Z",
      }),
      api: {
        ready: () => undefined,
        ...(why !== undefined ? { notReady: () => why } : {}),
        log: () => {},
      },
    });
    try {
      const r = await get("/v1/slots");
      expect(r.status).toBe(503);
      expect(JSON.parse(r.body).error).toMatchObject({ code: "unavailable", reason });
      expect(r.retryAfter).toBe(retryAfter);
      expect(JSON.parse(r.body).error["retry_after"]).toBe(
        retryAfter === undefined ? undefined : Number(retryAfter),
      );
    } finally {
      await l.close();
    }
  });
});

describe("connections kept idle", () => {
  const health = () => ({
    state: "ready" as const,
    version: "1.2.3",
    pid: 42,
    since: "2026-11-14T00:00:00.000Z",
  });

  it("a request on one, sent while the process is held up for 7 s, is answered", async () => {
    const path = join(dir, "held.sock");
    const l = await listenLocal({ socketPath: path, health });
    // The caller on a thread of its own: it goes on while this one is held up.
    const caller = new Worker(
      `const { parentPort, workerData } = require("node:worker_threads");
       const http = require("node:http");
       const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
       const ports = new Set();
       const get = () => new Promise((done) => {
         const q = http.get({ socketPath: workerData, path: "/health", agent }, (r) => {
           r.resume();
           r.on("end", () => done({ status: r.statusCode, reused: q.reusedSocket }));
         });
         q.on("error", (e) => done({ error: e.code }));
       });
       get().then(async () => {
         parentPort.postMessage("idle");
         await new Promise((r) => setTimeout(r, 500));
         parentPort.postMessage(await get());
         agent.destroy();
       });`,
      { eval: true, workerData: path },
    );
    try {
      await once(caller, "message");
      const answer = once(caller, "message");
      // In the callback of a read, as a transaction's work is: a timer's would hide the case.
      await new Promise<void>((done) => {
        readFile(import.meta.filename, () => {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 7_000);
          done();
        });
      });
      expect((await answer)[0]).toEqual({ status: 200, reused: true });
    } finally {
      await caller.terminate();
      await l.close();
    }
  }, 30_000);

  it("a stop does not wait for one, nor for one that becomes idle during it", async () => {
    const path = join(dir, "stop.sock");
    const l = await listenLocal({ socketPath: path, health });
    const agent = new Agent({ keepAlive: true });
    try {
      // One idle; and one whose request is whole only after the stop began.
      await new Promise<void>((resolve, reject) => {
        const q = request({ socketPath: path, path: "/health", agent }, (res) => {
          expect(res.headers["keep-alive"]).toBe("timeout=80");
          res.resume();
          res.on("end", resolve);
        });
        q.on("error", reject);
        q.end();
      });
      const late = connect(path);
      await once(late, "connect");
      late.write("GET /health HTTP/1.1\r\nHost: x\r\n");
      await new Promise((r) => setTimeout(r, 50));
      const began = performance.now();
      const closed = l.close();
      late.write("\r\n");
      const [head] = await once(late, "data");
      expect(String(head)).toContain("200 OK");
      await closed;
      expect(performance.now() - began).toBeLessThan(5_000);
      late.destroy();
    } finally {
      agent.destroy();
    }
  }, 30_000);
});
