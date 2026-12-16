// A request body nested past the limit (05-surfaces §13), on the local service's socket: refused
// before it is parsed, never answered as an internal error. /v1 answers invalid_argument
// (malformed); /mcp a JSON-RPC error, as for a body that is not JSON. Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { httpRequest } from "./http-driver.fixture.ts";
import { type RunningService, runService } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-http-depth-"));
const home = join(root, "home");
let service: RunningService;
let session = "";

/** A write's body whose evidence holds an array nested `n` deep, the body's own levels included. */
const writeBody = (n: number) =>
  `{"sv":1,"evidence":[{"kind":"user_message","text":"t","x":${"[".repeat(n - 3)}${"]".repeat(n - 3)}}],"ops":[]}`;

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  session = readFileSync(sessionFile(home), "utf8").trim();
  service = await runService({ home, version: "t", signals: false, log: () => {} });
  expect(service.state).toBe("ready");
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("a request body nested past 64 levels", () => {
  it.each([65, 10_000, 200_000])(
    "/v1/writes, %i levels: 400 invalid_argument (malformed), saying the limit",
    async (n) => {
      const r = await httpRequest(home, {
        method: "POST",
        path: "/v1/writes",
        token: session,
        body: writeBody(n),
      });
      expect(r.status).toBe(400);
      const e = (JSON.parse(r.body) as { error: Record<string, unknown> }).error;
      expect([e["code"], e["reason"], e["param"]]).toEqual(["invalid_argument", "malformed", ""]);
      expect(String(e["message"])).toContain("64");
    },
    T,
  );

  it.each([65, 10_000])(
    "/v1/drafts, %i levels (a body read without a reviver): 400 invalid_argument, not 500",
    async (n) => {
      // The body and its document are two of the levels.
      const deep = `${"[".repeat(n - 2)}${"]".repeat(n - 2)}`;
      const r = await httpRequest(home, {
        method: "POST",
        path: "/v1/drafts",
        token: session,
        body: `{"document":{"slot":"deep","base_version":null,"x":${deep}}}`,
      });
      expect(r.status).toBe(400);
      const e = (JSON.parse(r.body) as { error: Record<string, unknown> }).error;
      expect([e["code"], e["reason"], e["param"]]).toEqual(["invalid_argument", "malformed", ""]);
      expect(String(e["message"])).toContain("64");
    },
    T,
  );

  it(
    "/v1/writes at 64 levels: not refused for its depth",
    async () => {
      const r = await httpRequest(home, {
        method: "POST",
        path: "/v1/writes",
        token: session,
        body: writeBody(64),
      });
      expect(r.status).not.toBe(500);
      expect(r.body).not.toContain("nests deeper");
    },
    T,
  );

  it.each([65, 10_000])(
    "/mcp, %i levels: a JSON-RPC error, not an internal one",
    async (n) => {
      // The message, its params and their arguments are three of the levels.
      const args = `${"[".repeat(n - 3)}${"]".repeat(n - 3)}`;
      const r = await httpRequest(home, {
        method: "POST",
        path: "/mcp",
        token: session,
        headers: {
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
        },
        body: `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"slot_list","arguments":{"x":${args}}}}`,
      });
      expect(r.status).toBe(400);
      const data = /^data: (.*)$/m.exec(r.body)?.[1] ?? r.body;
      const e = (JSON.parse(data) as { error: { code: number; message: string } }).error;
      expect(e.code).toBe(-32600);
      expect(e.message).toContain("64");
    },
    T,
  );
});
