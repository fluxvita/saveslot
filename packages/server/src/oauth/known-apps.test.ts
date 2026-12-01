// The list of known apps (05-surfaces §15 «认得出的应用»): what the file must be, and which host of a
// request is looked up. Fictional apps and hosts.

import type { OAuthClient } from "@fluxvita/saveslot-service";
import { describe, expect, it } from "vitest";
import { KnownAppsInvalid, knownApp, parseKnownApps } from "./known-apps.ts";

const ICON = "data:image/svg+xml;base64,PHN2Zy8+";
const list = (apps: unknown) => parseKnownApps(JSON.stringify(apps));
const APPS = list([
  { name: "Listed Agent", icon: ICON, hosts: ["agent.example", "www.agent.example"] },
  { name: "Docs Client", icon: "data:image/png;base64,iVBORw0KGgo=", hosts: ["client.example"] },
]);

const cimd = (host: string): OAuthClient => ({
  id: `https://${host}/oauth/client.json`,
  name: "What it calls itself",
  host,
  redirectUris: [],
  builtIn: false,
});
const dynamic: OAuthClient = {
  id: "dcr_x",
  name: "Other Name",
  redirectUris: [],
  builtIn: false,
  dynamic: true,
};

describe("the file", () => {
  it("each host is one app's; the name is trimmed", () => {
    const apps = list([
      { name: " Listed Agent ", icon: ICON, hosts: ["agent.example", "app.agent.example"] },
    ]);
    expect(apps.get("agent.example")).toEqual({ name: "Listed Agent", icon: ICON });
    expect(apps.get("app.agent.example")?.name).toBe("Listed Agent");
    expect(list([]).size).toBe(0);
  });

  it.each([
    ["{", "not JSON"],
    ['{"name":"x"}', "not an array of apps"],
    ["[1]", "app 1: not an object"],
    [
      JSON.stringify([{ name: "", icon: ICON, hosts: ["a.example"] }]),
      "app 1: name must be 1 to 60 characters",
    ],
    [
      JSON.stringify([{ name: "A", icon: "https://a.example/icon.png", hosts: ["a.example"] }]),
      "app 1 (A): icon must be",
    ],
    [
      JSON.stringify([{ name: "A", icon: "data:text/html;base64,PGI+", hosts: ["a.example"] }]),
      "app 1 (A): icon must be",
    ],
    [
      JSON.stringify([{ name: "A", icon: ICON, hosts: [] }]),
      "app 1 (A): hosts must list at least one host",
    ],
    [
      JSON.stringify([{ name: "A", icon: ICON, hosts: ["A.example"] }]),
      'app 1 (A): "A.example" is not a lowercase host name',
    ],
    [
      JSON.stringify([{ name: "A", icon: ICON, hosts: ["127.0.0.1"] }]),
      'app 1 (A): "127.0.0.1" is not a lowercase host name',
    ],
    [
      JSON.stringify([{ name: "A", icon: ICON, hosts: ["a.example:8443"] }]),
      'app 1 (A): "a.example:8443" is not a lowercase host name',
    ],
    [
      JSON.stringify([
        { name: "A", icon: ICON, hosts: ["a.example"] },
        { name: "B", icon: ICON, hosts: ["a.example"] },
      ]),
      "app 2 (B): host a.example is on the list twice",
    ],
  ])("%s: refused, %s", (text, what) => {
    expect(() => parseKnownApps(text)).toThrow(KnownAppsInvalid);
    expect(() => parseKnownApps(text)).toThrow(what);
  });
});

describe("the host a request is known by", () => {
  it("a client document: its ID's host", () => {
    expect(knownApp(APPS, cimd("client.example"), "https://elsewhere.example/cb")?.name).toBe(
      "Docs Client",
    );
    expect(knownApp(APPS, cimd("unlisted.example"), "https://agent.example/cb")).toBeUndefined();
  });

  it("a dynamically registered client: its https redirect's host only, whatever it calls itself", () => {
    expect(knownApp(APPS, dynamic, "https://www.agent.example/oauth/callback")?.name).toBe(
      "Listed Agent",
    );
    expect(knownApp(APPS, dynamic, "https://unlisted.example/cb")).toBeUndefined();
    expect(knownApp(APPS, dynamic, "http://127.0.0.1:8787/callback")).toBeUndefined();
    expect(knownApp(APPS, dynamic, "agent.example://oauth/callback")).toBeUndefined();
  });

  it("the CLI, or no list: none", () => {
    expect(
      knownApp(APPS, { ...cimd("agent.example"), builtIn: true }, "https://agent.example/cb"),
    ).toBeUndefined();
    expect(knownApp(undefined, dynamic, "https://agent.example/cb")).toBeUndefined();
  });
});
