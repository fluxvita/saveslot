// The list of known apps (05-surfaces §15 «Apps the deployment knows»): what the file must be, and which host of a
// request is looked up. Fictional apps and hosts.

import type { OAuthClient } from "@fluxvita/saveslot-service";
import { describe, expect, it } from "vitest";
import { KnownAppsInvalid, knownApp, noticeFor, parseKnownApps } from "./known-apps.ts";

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
      JSON.stringify([{ name: "A\u202e", icon: ICON, hosts: ["a.example"] }]),
      "app 1: name must be 1 to 60 characters",
    ],
    [
      JSON.stringify([{ name: "A", icon: ICON, hosts: ["a.example"], notices: { en: "x" } }]),
      'app 1 (A): key "notices" is not one of name, icon, hosts, operator, notice',
    ],
    [
      JSON.stringify([{ name: "A", icon: ICON, hosts: ["a.example"], Operator: "Example Ltd" }]),
      'app 1 (A): key "Operator" is not one of name, icon, hosts, operator, notice',
    ],
    [
      JSON.stringify([{ nmae: "A", icon: ICON, hosts: ["a.example"] }]),
      'app 1: key "nmae" is not one of name, icon, hosts, operator, notice',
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

describe("the operator and the notice", () => {
  const app = (more: object) => ({ name: "A", icon: ICON, hosts: ["a.example"], ...more });

  it("both optional; trimmed; the notice's one https link found, the sentence's end left out", () => {
    expect(list([app({})]).get("a.example")).toEqual({ name: "A", icon: ICON });
    const a = list([
      app({
        operator: " Example Data Ltd. ",
        notice: {
          en: " Reads your records to answer you. Withdraw under Connections; see https://a.example/privacy. ",
          "zh-CN": "读取你的记录用于回答。在“连接”里撤回，详见 https://a.example/隐私。",
        },
      }),
    ]).get("a.example");
    expect(a?.operator).toBe("Example Data Ltd.");
    const en =
      "Reads your records to answer you. Withdraw under Connections; see https://a.example/privacy.";
    expect(a?.notice?.en).toEqual({
      text: en,
      link: { at: en.indexOf("https:"), url: "https://a.example/privacy" },
    });
    expect(a?.notice?.["zh-CN"]?.link?.url).toBe("https://a.example/隐私");
    expect(list([app({ notice: { en: "No link here." } })]).get("a.example")?.notice).toEqual({
      en: { text: "No link here." },
    });
  });

  it("lengths count characters of the trimmed value; joiners allowed; a link keeps its own parentheses", () => {
    const smile = "\u{1f600}";
    const a = list([
      app({
        name: smile.repeat(60),
        operator: `${"x".repeat(120)} `,
        notice: { en: "See https://a.example/Foo_(bar)." },
      }),
    ]).get("a.example");
    expect(a?.name).toBe(smile.repeat(60));
    expect(a?.operator).toBe("x".repeat(120));
    expect(a?.notice?.en?.link?.url).toBe("https://a.example/Foo_(bar)");
    expect(() => list([app({ name: smile.repeat(61) })])).toThrow("name must be 1 to 60");
    const family = "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}";
    expect(list([app({ operator: `Example ${family}` })]).get("a.example")?.operator).toBe(
      `Example ${family}`,
    );
    const b = list([app({ notice: { en: "Or (https://a.example/q)." } })]).get("a.example");
    expect(b?.notice?.en?.link?.url).toBe("https://a.example/q");
  });

  it("in the page's language, else English, else the one it has", () => {
    const both = list([app({ notice: { en: "E", "zh-CN": "Z" } })]).get("a.example");
    const en = list([app({ notice: { en: "E" } })]).get("a.example");
    const zh = list([app({ notice: { "zh-CN": "Z" } })]).get("a.example");
    const none = list([app({})]).get("a.example");
    if (both === undefined || en === undefined || zh === undefined || none === undefined)
      throw new Error("not listed");
    expect([noticeFor(both, "zh")?.text, noticeFor(both, "en")?.text]).toEqual(["Z", "E"]);
    expect(noticeFor(en, "zh")?.text).toBe("E");
    expect(noticeFor(zh, "en")?.text).toBe("Z");
    expect(noticeFor(none, "en")).toBeUndefined();
  });

  it.each([
    [
      { operator: "" },
      "app 1 (A): operator must be 1 to 120 characters, with no control, line-breaking or invisible format characters",
    ],
    [{ operator: "x".repeat(121) }, "app 1 (A): operator must be 1 to 120 characters"],
    [{ operator: "A\nB" }, "app 1 (A): operator must be 1 to 120 characters"],
    [{ operator: "A\tB" }, "no control, line-breaking or invisible format characters"],
    [{ operator: 7 }, "app 1 (A): operator must be 1 to 120 characters"],
    // A bidi override would turn round the page's own words after it; separators and invisible
    // characters break "on one line" or hide what is shown.
    [{ operator: "Example \u202eLtd" }, "app 1 (A): operator must be 1 to 120 characters"],
    [{ operator: "Example \u2066Ltd" }, "app 1 (A): operator must be 1 to 120 characters"],
    [{ operator: "Example\u200bLtd" }, "app 1 (A): operator must be 1 to 120 characters"],
    [{ operator: "Example\u2028Ltd" }, "app 1 (A): operator must be 1 to 120 characters"],
    [{ operator: "\u{1f600}".repeat(121) }, "app 1 (A): operator must be 1 to 120 characters"],
    [{ notice: "text" }, "app 1 (A): notice must be an object of texts by language"],
    [{ notice: ["text"] }, "app 1 (A): notice must be an object of texts by language"],
    [{ notice: {} }, "app 1 (A): notice has no language"],
    [{ notice: { fr: "Texte" } }, 'app 1 (A): notice language "fr" is not one of en, zh-CN'],
    [{ notice: { zh: "文字" } }, 'app 1 (A): notice language "zh" is not one of en, zh-CN'],
    [
      { notice: { en: "" } },
      "app 1 (A): notice en must be on one line, 1 to 1000 characters, with no control, line-breaking or invisible format characters",
    ],
    [{ notice: { en: "x".repeat(1001) } }, "app 1 (A): notice en must be on one line"],
    [{ notice: { en: "one\ntwo" } }, "app 1 (A): notice en must be on one line"],
    [{ notice: { en: "one\u2029two" } }, "app 1 (A): notice en must be on one line"],
    [{ notice: { en: "Reads \u202eyour records" } }, "app 1 (A): notice en must be on one line"],
    [
      { notice: { en: "See http://a.example/privacy" } },
      "app 1 (A): notice en link must be an https URL",
    ],
    [{ notice: { en: "See ftp://a.example/p" } }, "app 1 (A): notice en link must be an https URL"],
    [
      { notice: { en: "See https://u:p@a.example/p" } },
      "app 1 (A): notice en link must be an https URL",
    ],
    [
      { notice: { en: "See https://a.example/p and https://a.example/q" } },
      "app 1 (A): notice en has more than one link",
    ],
  ])("%j: refused, %s", (more, what) => {
    const text = JSON.stringify([app(more)]);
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
