// The setup page in the HTTP API's messages (05-surfaces §14): with `SAVESLOT_SETUP_URL` set, a 401
// and a request to no route say where to read how to connect an agent, so an agent that reached the
// API by guessing finds the way in; without it, the messages are as they were. Code and reason do
// not change: programs decide by them.

import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallerResolver, Principal } from "@fluxvita/saveslot-service";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ApiContext } from "./api.ts";
import { type LocalListener, listenLocal } from "./local.ts";

const SETUP = "https://saveslot.example/setup";
const dir = mkdtempSync(join(tmpdir(), "saveslot-setup-hint-"));
const socketPath = join(dir, "s.sock");
let listener: LocalListener;
let setupUrl: string | undefined;

/** `Bearer good` is a user of tenant tn_a; no credential is missing; anything else is not good. */
const callers: CallerResolver = {
  async resolve(authorization) {
    if (authorization === undefined) return { code: "unauthenticated", reason: "missing" };
    if (authorization !== "Bearer good") return { code: "unauthenticated", reason: "invalid" };
    const principal: Principal = {
      kind: "user",
      actor: `u_${"1".repeat(26)}`,
      scopes: ["saveslot.read"],
      visibility: { kind: "all" },
    };
    return {
      principal,
      tenant: "tn_a",
      use: async (fn) =>
        fn({
          tenant: "tn_a",
          store: undefined as never,
          anchor: undefined as never,
          connections: undefined as never,
        }),
    };
  },
};

const call = (path: string, token?: string) =>
  new Promise<{ status: number; error: unknown }>((resolve, reject) => {
    const req = request(
      {
        socketPath,
        method: "GET",
        path,
        headers: token !== undefined ? { authorization: `Bearer ${token}` } : {},
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => {
          body += c;
        });
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, error: JSON.parse(body).error }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });

beforeAll(async () => {
  listener = await listenLocal({
    socketPath,
    health: () => ({ state: "ready", version: "t", pid: 1, since: "2026-12-15T00:00:00.000Z" }),
    api: {
      ready: () =>
        ({
          callers,
          ...(setupUrl !== undefined ? { setupUrl } : {}),
          cursors: undefined as never,
          windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
          now: () => "2026-12-15T00:00:00.000Z",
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

describe("the setup page in the HTTP API's messages", () => {
  it.each([
    [undefined, "", ""],
    [SETUP, `; to connect an agent, read ${SETUP}`, `; to connect an agent, read ${SETUP}`],
  ])("setup page %s", async (url, after401, after404) => {
    setupUrl = url;
    for (const [token, reason] of [
      [undefined, "missing"],
      ["old", "invalid"],
    ] as const) {
      expect(await call("/v1/slots", token)).toEqual({
        status: 401,
        error: {
          code: "unauthenticated",
          message: `the credential is not good${after401}`,
          reason,
        },
      });
    }
    expect(await call("/v1/slots/nutrition/tables/meals/rows", "good")).toEqual({
      status: 404,
      error: { code: "not_found", message: `no such route${after404}`, reason: "route" },
    });
  });
});
