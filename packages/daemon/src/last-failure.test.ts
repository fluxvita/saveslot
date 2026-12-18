// `run/last-failure.json` outlives the process that failed (./service.ts `say`): `stop()` does not
// settle before it is written. Its write is held back here, so that a stop that did not wait for
// it would settle first, every time, not only on a loaded runner.

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalHome } from "@fluxvita/saveslot-service/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { lastFailureFile, runService } from "./service.ts";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...fs,
    writeFile: async (...args: Parameters<typeof fs.writeFile>) => {
      if (String(args[0]).endsWith("last-failure.json")) {
        await new Promise((r) => setTimeout(r, 300));
      }
      return fs.writeFile(...args);
    },
  };
});

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const root = mkdtempSync(join(tmpdir(), "slf-"));
const template = join(root, "t");

beforeAll(async () => {
  await createLocalHome(template, testBackend());
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("a failed start's record", () => {
  it("is written by the time stop() settles, however late its write is", async () => {
    const h = join(root, "h");
    cpSync(template, h, { recursive: true });
    chmodSync(h, 0o700);
    chmodSync(join(h, "control"), 0o700);
    for (const f of ["credentials.json", "tenant.json"]) chmodSync(join(h, "control", f), 0o600);
    // An anchor file that does not parse: the tenant is not opened, and the start fails.
    writeFileSync(join(h, "control", "anchor.json"), "{", { mode: 0o600 });
    const s = await runService({
      home: h,
      version: "t",
      signals: false,
      log: () => {},
      testing: { backend: (o) => testBackend(o) },
    });
    expect(s.state).toBe("failed");
    await s.stop();
    expect(existsSync(lastFailureFile(h))).toBe(true);
    expect(JSON.parse(readFileSync(lastFailureFile(h), "utf8"))).toMatchObject({
      reason: s.reason,
    });
  });
});
