// Local `POST /web/session` when the tenant is not there to be read (13-web-viewer/03-local-access
// §2): an import holding it, or its data swapped and not yet reopened. The redemption is
// `unavailable` (`importing`), never a 500; the code is not consumed; nothing is logged as redeemed.

import { createServer, request } from "node:http";
import { ContractError, LocalWebSessions } from "@fluxvita/saveslot-service";
import { describe, expect, it } from "vitest";
import { type ApiContext, handleApi } from "./api.ts";

const NOW = "2026-12-01T09:00:00.000Z";
const ORIGIN = "http://127.0.0.1:1";

async function redeemWith(o: { importing: boolean; userThrows: boolean }) {
  const sessions = new LocalWebSessions();
  const { code } = sessions.issueCode(NOW, "a".repeat(64));
  const redeemed: string[] = [];
  const ctx = {
    callers: { resolve: async () => ({}), resolveWeb: async () => ({}) },
    now: () => NOW,
    warn: () => {},
    web: {
      mode: "local",
      origins: [ORIGIN],
      sessions,
      redeemed: (r: string) => redeemed.push(r),
      version: "0.0.0-test",
      importing: () => o.importing,
      user: () => {
        if (o.userThrows) {
          throw new ContractError("unavailable", "the tenant is being imported into", {
            reason: "importing",
          });
        }
        return { id: `u_${"1".repeat(26)}`, name: "robin" };
      },
    },
  } as unknown as ApiContext;
  const server = createServer((req, res) => {
    handleApi({ ready: () => ctx, log: () => {} }, req, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { port } = server.address() as { port: number };
    const got = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path: "/web/session",
          headers: { origin: ORIGIN, "content-type": "application/json" },
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8").on("data", (c: string) => {
            body += c;
          });
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify({ code }));
    });
    // The code afterwards, the tenant back: still good if it was not consumed.
    let after: string;
    try {
      sessions.redeem(code, NOW);
      after = "redeemed";
    } catch (e) {
      after = (e as { code: string }).code;
    }
    return { ...got, redeemed, after };
  } finally {
    await new Promise((r) => server.close(r));
  }
}

describe("local redemption without the tenant", () => {
  it.each([
    ["an import holding it", { importing: true, userThrows: false }],
    ["its data swapped, not yet reopened", { importing: false, userThrows: true }],
  ])("%s: 503 importing, the code not consumed, nothing logged as redeemed", async (_, o) => {
    const r = await redeemWith(o);
    expect(r.status).toBe(503);
    expect(JSON.parse(r.body).error).toMatchObject({ code: "unavailable", reason: "importing" });
    expect(r.after).toBe("redeemed");
    expect(r.redeemed).toEqual([]);
  });

  it("the tenant there: 200, logged ok once answered", async () => {
    const r = await redeemWith({ importing: false, userThrows: false });
    expect(r.status).toBe(200);
    expect(r.redeemed).toEqual(["ok"]);
    expect(r.after).toBe("code_used");
  });
});
