// Reading the list of known apps when the server starts (05-surfaces §15 «认得出的应用»): a file
// that cannot be read or used refuses, naming the file and the entry. Fictional apps.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ServerConfig } from "./server-config.ts";
import { KnownAppsRefused, readKnownApps } from "./server-known-apps.ts";

const dir = mkdtempSync(join(tmpdir(), "saveslot-known-apps-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const configWith = (knownAppsFile?: string) =>
  ({ ...(knownAppsFile === undefined ? {} : { knownAppsFile }) }) as ServerConfig;
const file = (name: string, text: string) => {
  const p = join(dir, name);
  writeFileSync(p, text);
  return p;
};

describe("readKnownApps", () => {
  it("not set: none", async () => {
    expect(await readKnownApps(configWith())).toBeUndefined();
  });

  it("a good file: the list by host", async () => {
    const p = file(
      "good.json",
      JSON.stringify([
        {
          name: "Listed Agent",
          icon: "data:image/png;base64,iVBORw0KGgo=",
          hosts: ["agent.example"],
        },
      ]),
    );
    expect((await readKnownApps(configWith(p)))?.get("agent.example")?.name).toBe("Listed Agent");
  });

  it("a file it cannot read, or an entry out of rule: refused, naming the file and the entry", async () => {
    const missing = join(dir, "missing.json");
    await expect(readKnownApps(configWith(missing))).rejects.toThrow(
      new KnownAppsRefused(`${missing} cannot be read`),
    );
    const bad = file(
      "bad.json",
      JSON.stringify([{ name: "A", icon: "https://a.example/i.png", hosts: ["a.example"] }]),
    );
    await expect(readKnownApps(configWith(bad))).rejects.toThrow(KnownAppsRefused);
    await expect(readKnownApps(configWith(bad))).rejects.toThrow(`${bad}: app 1 (A): icon must be`);
  });
});
