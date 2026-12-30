// Which of the viewer's files are cached for a year (13-web-viewer/01-origins §3): those the build's
// manifest lists, never one guessed from its name, never the entry page.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { HASHED_HEADERS, hashedFiles, serveWebFile } from "./web-files.ts";

const root = mkdtempSync(join(tmpdir(), "saveslot-web-files-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let n = 0;
/** A build directory, with `manifest` as `.vite/manifest.json`'s text when given. */
function build(manifest?: string): string {
  const dir = join(root, `build${n++}`);
  mkdirSync(join(dir, ".vite"), { recursive: true });
  if (manifest !== undefined) writeFileSync(join(dir, ".vite", "manifest.json"), manifest);
  return dir;
}

describe("hashedFiles", () => {
  it("the files the manifest lists: each chunk's file, its css and its assets; never the entry page", async () => {
    const dir = build(
      JSON.stringify({
        "index.html": {
          file: "assets/index-Ab12Cd34.js",
          css: ["assets/index-Cc11Dd22.css"],
          assets: ["assets/logo-Ee33Ff44.svg"],
          isEntry: true,
        },
        "src/chart.ts": { file: "assets/chart-Gg55Hh66.js", isDynamicEntry: true },
        "page.html": { file: "index.html" },
      }),
    );
    expect([...(await hashedFiles(dir))].sort()).toEqual([
      "assets/chart-Gg55Hh66.js",
      "assets/index-Ab12Cd34.js",
      "assets/index-Cc11Dd22.css",
      "assets/logo-Ee33Ff44.svg",
    ]);
  });

  it("no manifest, or one not of its form: none, so nothing is cached for long", async () => {
    for (const manifest of [
      undefined,
      "not json",
      "[1, 2]",
      "null",
      '{"a": "b"}',
      '{"a": {"file": 5}}',
    ]) {
      expect((await hashedFiles(build(manifest))).size, String(manifest)).toBe(0);
    }
  });
});

describe("serveWebFile", () => {
  it("with no manifest, a file named like a hashed one is served no-cache", async () => {
    const dir = realpathSync(build());
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "index.html"), "<!doctype html>");
    writeFileSync(join(dir, "assets", "index-Ab12Cd34.js"), "export {};");
    const hashed = await hashedFiles(dir);
    const server = createServer((req, res) => {
      void serveWebFile(req, res, dir, new URL(req.url ?? "/", "http://x").pathname, hashed);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address() as { port: number };
      const got = await new Promise<{ status: number; cache: unknown }>((resolve, reject) => {
        const req = request(
          { host: "127.0.0.1", port, path: "/assets/index-Ab12Cd34.js" },
          (res) => {
            res.resume();
            res.on("end", () =>
              resolve({ status: res.statusCode ?? 0, cache: res.headers["cache-control"] }),
            );
          },
        );
        req.on("error", reject);
        req.end();
      });
      expect(got).toEqual({ status: 200, cache: "no-cache" });
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it("the sandboxed page is given with its sandbox however its address is written, and not at all without an origin", async () => {
    const dir = realpathSync(build());
    mkdirSync(join(dir, "s"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "index.html"), "the viewer");
    writeFileSync(join(dir, "s", "index.html"), "the sandboxed page");
    writeFileSync(join(dir, "assets", "s-Ab12Cd34.js"), "export {};");
    writeFileSync(join(dir, "plain.txt"), "x");
    const hashed = new Set(["assets/s-Ab12Cd34.js"]);
    let origin: string | undefined = "https://view.example";
    const server = createServer((req, res) => {
      void serveWebFile(req, res, dir, req.url ?? "/", hashed, origin);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    const get = (path: string) =>
      new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>(
        (resolve, reject) => {
          const req = request({ host: "127.0.0.1", port, path }, (res) => {
            let body = "";
            res.setEncoding("utf8").on("data", (c: string) => {
              body += c;
            });
            res.on("end", () =>
              resolve({ status: res.statusCode ?? 0, headers: res.headers, body }),
            );
          });
          req.on("error", reject);
          req.end();
        },
      );
    try {
      const ways = ["/s/", "/s/index.html", "/%73/index.html", "/s/%69ndex.html", "/S/index.html"];
      for (const path of ways) {
        const { status, headers, body } = await get(path);
        // Another case of the name is the same file on some file systems, and no file on others.
        if (path.startsWith("/S") && status === 404) continue;
        expect([path, status, body]).toEqual([path, 200, "the sandboxed page"]);
        const csp = String(headers["content-security-policy"]);
        expect(csp).toMatch(
          /^sandbox allow-scripts allow-top-navigation-by-user-activation; default-src https:\/\/view\.example;/,
        );
        expect(csp).not.toMatch(/'self'|allow-same-origin/);
        expect(csp).toContain("frame-ancestors 'none'");
        // Nothing injected into the page can send elsewhere.
        expect(csp.split("; ")).toContain("connect-src https://view.example");
        expect(headers).toMatchObject({
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          "x-robots-tag": "noindex",
        });
        expect(headers).not.toHaveProperty("cross-origin-opener-policy");
      }
      // Only what the build named by its content can be read by a page without an origin.
      const open = async (path: string) => (await get(path)).headers["access-control-allow-origin"];
      expect(await open("/assets/s-Ab12Cd34.js")).toBe("*");
      for (const path of ["/", "/s/", "/plain.txt", "/artifacts/ar_1"])
        expect(await open(path)).toBeUndefined();
      expect((await get("/")).headers["content-security-policy"]).not.toContain("sandbox");
      // Local mode: nothing is shared.
      origin = undefined;
      for (const path of ["/s/", "/s/index.html"]) expect((await get(path)).status).toBe(404);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it("the hashed files' headers go with their directory: other headers, another directory", () => {
    // To change either, change both: what browsers kept with the headers before is for a year.
    const config = readFileSync(new URL("../../web/vite.config.ts", import.meta.url), "utf8");
    expect([/assetsDir: "([^"]+)"/.exec(config)?.[1], HASHED_HEADERS]).toEqual([
      "static/1",
      {
        "cache-control": "public, max-age=31536000, immutable",
        "access-control-allow-origin": "*",
      },
    ]);
  });
});
