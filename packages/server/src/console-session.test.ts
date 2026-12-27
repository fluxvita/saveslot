// How a session of a grant is told to be a console session (docs/spec/13-web-viewer/
// 08-reverification.md «Which operations need it»), where it cannot be told: the operation is not
// run. The callers are a stand-in that counts the tenants it lends; the rest is in
// packages/daemon/src/confirmations.test.ts.

import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CallerResolver,
  LocalPendingOperations,
  type Principal,
} from "@fluxvita/saveslot-service";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { ApiContext } from "./api.ts";
import { type LocalListener, listenLocal } from "./local.ts";

const NOW = "2026-12-28T00:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "saveslot-console-session-"));
const socketPath = join(dir, "s.sock");
let listener: LocalListener;
let given: Partial<ApiContext> = {};
let lent = 0;

const callers: CallerResolver = {
  async resolve() {
    const principal: Principal = {
      kind: "user",
      actor: `u_${"1".repeat(26)}`,
      scopes: ["saveslot.read"],
      visibility: { kind: "all" },
    };
    return {
      principal,
      tenant: "tn_a",
      grant: "og_1",
      use: async () => {
        lent++;
        throw new Error("lent");
      },
    };
  },
};

const call = (method: string, path: string) =>
  new Promise<{ status: number; code: string }>((resolve, reject) => {
    const headers = { authorization: "Bearer x" };
    const req = request({ socketPath, method, path, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (c: string) => {
        body += c;
      });
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, code: JSON.parse(body).error.code }),
      );
    });
    req.on("error", reject);
    req.end();
  });

beforeAll(async () => {
  listener = await listenLocal({
    socketPath,
    health: () => ({ state: "ready", version: "t", pid: 1, since: NOW }),
    api: {
      ready: () =>
        ({
          callers,
          ...given,
          cursors: undefined as never,
          windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
          now: () => NOW,
          warn: () => {},
        }) satisfies ApiContext,
      log: () => {},
    },
  });
});
afterAll(async () => {
  await listener.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  lent = 0;
});

const pending = new LocalPendingOperations({ now: () => NOW, live: () => true });
const consoleSession = async () => ({ from: "console", grant: "og_1", sid: "ps" }) as const;

it.each([
  ["no way to tell which kind it is", { pending }],
  ["nowhere to hold what it asks for", { consoleSession }],
])("%s: neither run nor approved", async (_, o) => {
  given = o;
  for (const [method, path] of [
    ["GET", "/v1/export"],
    ["POST", `/v1/confirmations/cf_${"0".repeat(16)}/approve`],
  ] as const)
    expect(await call(method, path)).toEqual({ status: 500, code: "internal" });
  expect(lent).toBe(0);
});

it("its grant voided since it was authenticated: 401, and nothing is run", async () => {
  given = { pending, consoleSession: async () => "ended" };
  expect(await call("GET", "/v1/export")).toEqual({ status: 401, code: "unauthenticated" });
  expect(lent).toBe(0);
});
