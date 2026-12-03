// Reading the client profiles when the server starts (05-surfaces §15 «客户端配置»): a file that
// cannot be read or used refuses, naming the file and the entry. Fictional hosts.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { profileOfClient } from "@fluxvita/saveslot-service";
import { afterAll, describe, expect, it } from "vitest";
import { ClientProfilesRefused, readClientProfiles } from "./server-client-profiles.ts";
import type { ServerConfig } from "./server-config.ts";

const dir = mkdtempSync(join(tmpdir(), "saveslot-client-profiles-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const configWith = (clientProfilesFile?: string) =>
  ({ ...(clientProfilesFile === undefined ? {} : { clientProfilesFile }) }) as ServerConfig;
const file = (name: string, text: string) => {
  const p = join(dir, name);
  writeFileSync(p, text);
  return p;
};

describe("readClientProfiles", () => {
  it("not set: none", async () => {
    expect(await readClientProfiles(configWith())).toBeUndefined();
  });

  it("a good file: its profiles", async () => {
    const p = file(
      "good.json",
      JSON.stringify([{ profile: "fixed", client_id_prefixes: ["https://agent.example/c/"] }]),
    );
    const profiles = await readClientProfiles(configWith(p));
    expect(profileOfClient(profiles, "https://agent.example/c/one.json")).toBe("fixed");
  });

  it("a file it cannot read, or an entry out of rule: refused, naming the file and the entry", async () => {
    const missing = join(dir, "missing.json");
    await expect(readClientProfiles(configWith(missing))).rejects.toThrow(
      new ClientProfilesRefused(`${missing} cannot be read`),
    );
    const bad = file(
      "bad.json",
      JSON.stringify([{ profile: "fixed", redirect_hosts: ["A.example"] }]),
    );
    await expect(readClientProfiles(configWith(bad))).rejects.toThrow(ClientProfilesRefused);
    await expect(readClientProfiles(configWith(bad))).rejects.toThrow(`${bad}: entry 1:`);
  });
});
