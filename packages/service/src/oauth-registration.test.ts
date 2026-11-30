// Dynamic client registration (05-surfaces §15 «动态客户端注册»): what a registration takes and refuses,
// the signed client ID it gives, and when that ID is a client — signed here within 90 days, or
// granted — and when it is not. Fictional clients and keys.

import { describe, expect, it } from "vitest";
import { connectionSource } from "./caller-source.ts";
import type { DerivedKeys } from "./cursor.ts";
import { ClientError } from "./oauth-client.ts";
import {
  DCR_CLIENT_SECONDS,
  dynamicClient,
  RegistrationError,
  registerClient,
  registrableRedirect,
} from "./oauth-registration.ts";

const NOW = "2026-11-30T08:00:00.000Z";
/** Keys by ID, each ID's secret its own whichever is current. */
const keys = (current: string, ...ids: string[]): DerivedKeys => ({
  current,
  byId: new Map([current, ...ids].map((id) => [id, Buffer.alloc(32, id)])),
});
const K1 = { keys: keys("k1") };
const later = (s: number) => new Date(Date.parse(NOW) + s * 1000).toISOString();
const never = async () => false;
const always = async () => true;

const register = (body: unknown, o = K1) => registerClient(body, o, NOW);
const refusal = (body: unknown) => {
  try {
    register(body);
  } catch (e) {
    if (e instanceof RegistrationError) return e.code;
    throw e;
  }
  return undefined;
};
const problem = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ClientError) return e.code;
    throw e;
  }
  return undefined;
};

describe("registering", () => {
  it("gives a dcr_ client ID, the metadata registered, and no secret", () => {
    const r = register({
      redirect_uris: ["https://agent.example/callback"],
      client_name: "  Example Agent  ",
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: "saveslot.read saveslot.write",
      logo_uri: "https://agent.example/logo.png",
    });
    expect(r.client_id).toMatch(/^dcr_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    expect(r).toEqual({
      client_id: r.client_id,
      client_id_issued_at: Math.floor(Date.parse(NOW) / 1000),
      client_name: "Example Agent",
      redirect_uris: ["https://agent.example/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
    expect(JSON.stringify(r)).not.toContain("secret");
    // What it ignores is not carried in the ID.
    expect(
      Buffer.from(r.client_id.slice(4).split(".")[0] as string, "base64url").toString(),
    ).not.toContain("logo");
  });

  it("without a name or grant types: unnamed, both grants", () => {
    const r = register({ redirect_uris: ["http://127.0.0.1:33418/callback"] });
    expect(r.client_name).toBeUndefined();
    expect(r.grant_types).toEqual(["authorization_code", "refresh_token"]);
  });

  it("stays short for a usual registration", () => {
    const r = register({
      client_name: "Example Agent",
      redirect_uris: ["https://agent.example/api/mcp/auth_callback"],
    });
    expect(r.client_id.length).toBeLessThan(300);
  });

  it.each([
    ["no body object", [], "invalid_client_metadata"],
    ["no redirect URIs", {}, "invalid_redirect_uri"],
    ["an empty list", { redirect_uris: [] }, "invalid_redirect_uri"],
    [
      "six redirect URIs",
      { redirect_uris: Array.from({ length: 6 }, (_, i) => `https://a.example/${i}`) },
      "invalid_redirect_uri",
    ],
    ["a bad redirect URI", { redirect_uris: ["javascript:alert(1)"] }, "invalid_redirect_uri"],
    [
      "a name of 65 characters",
      { redirect_uris: ["https://a.example/cb"], client_name: "x".repeat(65) },
      "invalid_client_metadata",
    ],
    [
      "a name of two lines",
      { redirect_uris: ["https://a.example/cb"], client_name: "Example\nAgent" },
      "invalid_client_metadata",
    ],
    [
      "a name that turns the text around",
      { redirect_uris: ["https://a.example/cb"], client_name: "Example‮Agent" },
      "invalid_client_metadata",
    ],
    [
      "a name that is not a string",
      { redirect_uris: ["https://a.example/cb"], client_name: 7 },
      "invalid_client_metadata",
    ],
    [
      "a confidential client",
      {
        redirect_uris: ["https://a.example/cb"],
        token_endpoint_auth_method: "client_secret_basic",
      },
      "invalid_client_metadata",
    ],
    [
      "another grant type",
      { redirect_uris: ["https://a.example/cb"], grant_types: ["client_credentials"] },
      "invalid_client_metadata",
    ],
    [
      "another response type",
      { redirect_uris: ["https://a.example/cb"], response_types: ["token"] },
      "invalid_client_metadata",
    ],
    [
      "a scope this service does not have",
      { redirect_uris: ["https://a.example/cb"], scope: "saveslot.read admin" },
      "invalid_client_metadata",
    ],
  ])("refuses %s", (_what, body, code) => {
    expect(refusal(body)).toBe(code);
  });
});

describe("redirect URIs a registration may give", () => {
  it.each([
    "https://agent.example/callback",
    "https://agent.example",
    "http://127.0.0.1:8787/callback",
    "http://[::1]/callback",
    "http://localhost:8787/callback",
    "cursor://anysphere.cursor-mcp/oauth/callback",
    "com.example.agent:/oauth",
  ])("takes %s", (uri) => {
    expect(registrableRedirect(uri)).toBe(true);
  });

  it.each([
    "https://192.0.2.1/callback",
    "https://[2001:db8::1]/callback",
    "https://user@agent.example/callback",
    "https://agent.example/callback#frag",
    "http://agent.example/callback",
    "javascript:alert(1)",
    "data:text/html,hi",
    "file:///etc/passwd",
    "intent://scan#Intent;end",
    "wss://agent.example/socket",
    "ftp://agent.example/",
    "about:blank",
    `https://agent.example/${"x".repeat(250)}`,
    "not a URL",
    "",
  ])("refuses %s", (uri) => {
    expect(registrableRedirect(uri)).toBe(false);
  });
});

describe("a dynamically registered client ID", () => {
  const id = register({
    client_name: "Example Agent",
    redirect_uris: ["https://agent.example/callback", "http://127.0.0.1/cb"],
  }).client_id;

  it("is the client it registered, signed here", async () => {
    expect(await dynamicClient(id, K1, NOW, never)).toEqual({
      id,
      name: "Example Agent",
      redirectUris: ["https://agent.example/callback", "http://127.0.0.1/cb"],
      builtIn: false,
      dynamic: true,
    });
  });

  it("is good until 90 days after its issue; after, only while it has a grant in use", async () => {
    const lastSecond = later(DCR_CLIENT_SECONDS - 1);
    const past = later(DCR_CLIENT_SECONDS);
    expect((await dynamicClient(id, K1, lastSecond, never)).id).toBe(id);
    expect(await problem(dynamicClient(id, K1, past, never))).toBe("client_unknown");
    expect((await dynamicClient(id, K1, past, always)).id).toBe(id);
  });

  it("is still good after the key rotates, while the old key is held", async () => {
    expect((await dynamicClient(id, { keys: keys("k2", "k1") }, NOW, never)).id).toBe(id);
  });

  it("signed by a key no longer held: only while it has a grant in use", async () => {
    const other = { keys: keys("k2") };
    expect(await problem(dynamicClient(id, other, NOW, never))).toBe("client_unknown");
    expect((await dynamicClient(id, other, NOW, always)).id).toBe(id);
  });

  it("changed in any part is not this server's", async () => {
    const [payload, sig] = id.slice(4).split(".") as [string, string];
    const body = JSON.parse(Buffer.from(payload, "base64url").toString());
    const forged = Buffer.from(
      JSON.stringify({ ...body, r: ["https://attacker.example/cb"] }),
    ).toString("base64url");
    expect(await problem(dynamicClient(`dcr_${forged}.${sig}`, K1, NOW, never))).toBe(
      "client_unknown",
    );
    const flipped = `${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`;
    expect(await problem(dynamicClient(`dcr_${payload}.${flipped}`, K1, NOW, never))).toBe(
      "client_unknown",
    );
  });

  it("is never taken while registration is off, granted or not", async () => {
    expect(await problem(dynamicClient(id, undefined, NOW, always))).toBe("client_unknown");
  });

  it("not of the form is malformed", async () => {
    for (const bad of ["dcr_", "dcr_abc", "dcr_!!.x", `dcr_${"a".repeat(10)}.${"b".repeat(43)}`]) {
      expect(await problem(dynamicClient(bad, K1, NOW, always))).toBe("client_id_malformed");
    }
  });

  it("asks for its grants only when not signed here", async () => {
    let asked = 0;
    const counting = async () => {
      asked++;
      return false;
    };
    await dynamicClient(id, K1, NOW, counting);
    expect(asked).toBe(0);
    await problem(dynamicClient(id, { keys: keys("k9") }, NOW, counting));
    expect(asked).toBe(1);
  });

  it("is recorded in a call as dynamic, with nothing of its ID", () => {
    const marked = register({
      client_name: "MARKER_name",
      redirect_uris: ["https://agent.example/MARKER_path"],
    }).client_id;
    const source = connectionSource("oauth", marked);
    expect(source).toEqual({ via: "oauth", registration: "dynamic" });
    expect(JSON.stringify(source)).not.toContain("MARKER");
  });
});
