// The client profiles setting (05-surfaces §15 «客户端配置»): what the file may hold, and which
// clients a profile matches: a client document's ID by its host and path prefix, a dynamically
// registered client by every one of its redirect URIs. Fictional hosts.

import { describe, expect, it } from "vitest";
import { CLI_CLIENT, type OAuthClient } from "./oauth-client.ts";
import {
  ClientProfilesInvalid,
  parseClientProfiles,
  profileOf,
  recordedProfile,
} from "./oauth-profiles.ts";

const SETTING = parseClientProfiles(
  JSON.stringify({
    fixed: {
      client_id_prefixes: ["https://agent.example/clients/", "https://other.example/client.json"],
      redirect_hosts: ["redirect.agent.example", "redirect-2.agent.example"],
    },
  }),
);

const document = (id: string): OAuthClient => ({
  id,
  name: "A",
  host: new URL(id).hostname,
  redirectUris: ["https://anywhere.example/cb"],
  builtIn: false,
});
const dynamic = (...redirectUris: string[]): OAuthClient => ({
  id: "dcr_x",
  name: "A",
  redirectUris,
  builtIn: false,
  dynamic: true,
});

describe("profileOf", () => {
  it("a client document under a prefix: the profile", () => {
    expect(profileOf(SETTING, document("https://agent.example/clients/one.json"))).toBe("fixed");
    expect(profileOf(SETTING, document("https://agent.example/clients/a/b.json"))).toBe("fixed");
    expect(profileOf(SETTING, document("https://other.example/client.json"))).toBe("fixed");
  });

  it("a client document beside a prefix, or on another host: the default", () => {
    // Not below the path: a prefix ending in `/` covers its own folder only.
    expect(profileOf(SETTING, document("https://agent.example/clientsX/one.json"))).toBe("default");
    expect(profileOf(SETTING, document("https://agent.example/other/one.json"))).toBe("default");
    // A prefix without `/` at its end is that one document, nothing that starts with it.
    expect(profileOf(SETTING, document("https://other.example/client.json.evil"))).toBe("default");
    expect(profileOf(SETTING, document("https://sub.agent.example/clients/one.json"))).toBe(
      "default",
    );
  });

  it("a dynamically registered client: every redirect URI https on a listed host", () => {
    expect(
      profileOf(
        SETTING,
        dynamic("https://redirect.agent.example/cb", "https://redirect-2.agent.example/cb"),
      ),
    ).toBe("fixed");
  });

  it("a partial match is no match: one redirect URI off the list, or not https", () => {
    expect(
      profileOf(
        SETTING,
        dynamic("https://redirect.agent.example/cb", "https://attacker.example/cb"),
      ),
    ).toBe("default");
    expect(profileOf(SETTING, dynamic("http://redirect.agent.example/cb"))).toBe("default");
    expect(profileOf(SETTING, dynamic("com.agent.app:/cb"))).toBe("default");
    expect(profileOf(SETTING, dynamic())).toBe("default");
  });

  it("a redirect host does not match a client document, nor a prefix a dynamic client", () => {
    expect(profileOf(SETTING, document("https://redirect.agent.example/client.json"))).toBe(
      "default",
    );
  });

  it("the CLI, and no setting at all: the default", () => {
    expect(profileOf(SETTING, CLI_CLIENT)).toBe("default");
    expect(profileOf(undefined, document("https://agent.example/clients/one.json"))).toBe(
      "default",
    );
  });
});

describe("parseClientProfiles", () => {
  it.each([
    ["not JSON", "{", "not JSON"],
    ["a list", "[]", "not an object of profiles"],
    [
      "an unknown profile",
      '{"strict": {"redirect_hosts": ["a.example"]}}',
      '"strict" is not a profile',
    ],
    ["the default", '{"default": {"redirect_hosts": ["a.example"]}}', '"default" is not a profile'],
    ["an unknown key", '{"fixed": {"hosts": ["a.example"]}}', '"hosts" is not a key'],
    ["nothing to match", '{"fixed": {}}', "fixed: matches no client"],
    [
      "an http prefix",
      '{"fixed": {"client_id_prefixes": ["http://a.example/c/"]}}',
      "client_id_prefixes 1",
    ],
    [
      "a prefix with no path",
      '{"fixed": {"client_id_prefixes": ["https://a.example/"]}}',
      "client_id_prefixes 1",
    ],
    [
      "a prefix with a query",
      '{"fixed": {"client_id_prefixes": ["https://a.example/c?x=1"]}}',
      "client_id_prefixes 1",
    ],
    [
      "a prefix with a port",
      '{"fixed": {"client_id_prefixes": ["https://a.example:8443/c/"]}}',
      "client_id_prefixes 1",
    ],
    [
      "an upper-case host",
      '{"fixed": {"redirect_hosts": ["A.example"]}}',
      "not a lowercase host name",
    ],
    ["a host twice", '{"fixed": {"redirect_hosts": ["a.example", "a.example"]}}', "listed twice"],
  ])("%s: refused", (_, text, message) => {
    expect(() => parseClientProfiles(text)).toThrow(ClientProfilesInvalid);
    expect(() => parseClientProfiles(text)).toThrow(message);
  });
});

describe("recordedProfile", () => {
  it("a profile this version does not know, or none: the default", () => {
    expect(recordedProfile("fixed")).toBe("fixed");
    expect(recordedProfile(null)).toBe("default");
    expect(recordedProfile("later")).toBe("default");
  });
});
