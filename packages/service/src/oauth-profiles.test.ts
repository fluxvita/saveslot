// Client profiles (05-surfaces §15 «客户端配置»): the setting's rules, and which client matches which
// profile. Fictional hosts and keys.

import { describe, expect, it } from "vitest";
import type { DerivedKeys } from "./cursor.ts";
import { CLI_CLIENT_ID, CONSOLE_CLIENT_ID } from "./oauth-client.ts";
import { ClientProfilesInvalid, parseClientProfiles, profileOfClient } from "./oauth-profiles.ts";
import { registerClient } from "./oauth-registration.ts";

const keys: DerivedKeys = { current: "k1", byId: new Map([["k1", Buffer.alloc(32, 1)]]) };
const NOW = "2026-12-03T08:00:00.000Z";
const dcr = (...redirect_uris: string[]) =>
  registerClient({ redirect_uris, client_name: "Example" }, { keys }, NOW).client_id;

const PROFILES = parseClientProfiles(
  JSON.stringify([
    {
      profile: "fixed",
      client_id_prefixes: ["https://agent.example/clients/"],
      redirect_hosts: ["callback.agent.example", "callback-2.agent.example"],
    },
  ]),
);

describe("the setting", () => {
  it("takes entries with prefixes, hosts or both", () => {
    expect(
      parseClientProfiles(
        JSON.stringify([
          { profile: "fixed", redirect_hosts: ["a.example"] },
          { profile: "fixed", client_id_prefixes: ["https://b.example/c"] },
        ]),
      ).rules,
    ).toHaveLength(2);
    expect(parseClientProfiles("[]").rules).toEqual([]);
  });

  it.each([
    ["not JSON", "{", "not JSON"],
    ["not an array", "{}", "not an array"],
    ["an unknown profile", '[{"profile":"other","redirect_hosts":["a.example"]}]', "profile"],
    ["an unknown key", '[{"profile":"fixed","hosts":["a.example"]}]', "unknown key hosts"],
    ["nothing to match", '[{"profile":"fixed"}]', "at least one"],
    ["a host with a port", '[{"profile":"fixed","redirect_hosts":["a.example:443"]}]', "host"],
    ["an upper-case host", '[{"profile":"fixed","redirect_hosts":["A.example"]}]', "host"],
    [
      "a host twice",
      '[{"profile":"fixed","redirect_hosts":["a.example"]},{"profile":"fixed","redirect_hosts":["a.example"]}]',
      "twice",
    ],
    [
      "an http prefix",
      '[{"profile":"fixed","client_id_prefixes":["http://a.example/c"]}]',
      "https",
    ],
    [
      "a prefix without a path",
      '[{"profile":"fixed","client_id_prefixes":["https://a.example/"]}]',
      "path",
    ],
    [
      "a prefix with a query",
      '[{"profile":"fixed","client_id_prefixes":["https://a.example/c?x=1"]}]',
      "query",
    ],
  ])("refuses %s", (_, text, says) => {
    expect(() => parseClientProfiles(text)).toThrow(ClientProfilesInvalid);
    expect(() => parseClientProfiles(text)).toThrow(says);
  });
});

describe("matching a client", () => {
  it("a client ID document by its host and path prefix", () => {
    expect(profileOfClient(PROFILES, "https://agent.example/clients/one.json")).toBe("fixed");
    expect(profileOfClient(PROFILES, "https://agent.example/other/one.json")).toBeUndefined();
    expect(profileOfClient(PROFILES, "https://evil.example/clients/one.json")).toBeUndefined();
    expect(profileOfClient(PROFILES, "https://sub.agent.example/clients/one.json")).toBeUndefined();
  });

  it("a dynamically registered client when every redirect URI is https on the listed hosts", () => {
    expect(profileOfClient(PROFILES, dcr("https://callback.agent.example/cb"))).toBe("fixed");
    expect(
      profileOfClient(
        PROFILES,
        dcr("https://callback.agent.example/cb", "https://callback-2.agent.example/cb"),
      ),
    ).toBe("fixed");
    // One redirect URI off the list: a code could go there, so the client is not the listed one's.
    expect(
      profileOfClient(
        PROFILES,
        dcr("https://callback.agent.example/cb", "https://elsewhere.example/cb"),
      ),
    ).toBeUndefined();
    expect(profileOfClient(PROFILES, dcr("http://127.0.0.1:8080/cb"))).toBeUndefined();
  });

  it("never saveslot's own clients, and nothing without the setting", () => {
    expect(profileOfClient(PROFILES, CLI_CLIENT_ID)).toBeUndefined();
    expect(profileOfClient(PROFILES, CONSOLE_CLIENT_ID)).toBeUndefined();
    expect(profileOfClient(undefined, "https://agent.example/clients/one.json")).toBeUndefined();
  });
});
