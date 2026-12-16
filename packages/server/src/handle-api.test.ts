// handleApi when its service's context cannot be had: whatever throws there is a bare 500 for that
// request, never a rejection left to end the process (the local service's loopback listener asks
// for its context while an import may have the tenant closed).

import { createServer, request } from "node:http";
import { describe, expect, it } from "vitest";
import { handleApi } from "./api.ts";

describe("handleApi", () => {
  it("a context that throws: 500 with no body, and nothing unhandled", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    const server = createServer((req, res) => {
      handleApi(
        {
          ready: () => {
            throw new Error("the tenant is not open");
          },
          log: () => {},
        },
        req,
        res,
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address() as { port: number };
      const got = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = request({ host: "127.0.0.1", port, path: "/web/session" }, (res) => {
          let body = "";
          res.setEncoding("utf8").on("data", (c: string) => {
            body += c;
          });
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        });
        req.setTimeout(5000, () => req.destroy(new Error("no answer")));
        req.on("error", reject);
        req.end();
      });
      await new Promise((r) => setImmediate(r));
      expect(got).toEqual({ status: 500, body: "" });
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await new Promise((r) => server.close(r));
    }
  });
});
