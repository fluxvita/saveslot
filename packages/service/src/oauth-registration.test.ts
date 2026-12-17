// Dynamic client registration (05-surfaces §15 «Dynamic client registration»): what a registration takes and refuses,
// the signed client ID it gives, and when that ID is a client — signed with a key still held,
// however long ago, or granted — and when it is not. Fictional clients and keys.

import { describe, expect, it } from "vitest";
import { connectionSource } from "./caller-source.ts";
import type { DerivedKeys } from "./cursor.ts";
import { ClientError } from "./oauth-client.ts";
import {
  DCR_CLIENT_ID_MAX,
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

  it("gives an ID within its bound for five redirect URIs of 255 characters", () => {
    const r = register({
      client_name: "x".repeat(64),
      redirect_uris: Array.from(
        { length: 5 },
        (_, i) => `https://a.example/${i}${"p".repeat(236)}`,
      ),
    });
    expect(r.client_id.length).toBeLessThanOrEqual(DCR_CLIENT_ID_MAX);
  });

  // The six a host family registers at once (one per environment, two paths each), with path
  // lengths of the kind it uses: no count limit turns them away.
  const SIX = ["", "-sandbox", "-test"].flatMap((env) =>
    ["r", "a"].map(
      (p) => `https://oauth-redirect${env}.googleusercontent.com/${p}/example-project-0123456789`,
    ),
  );

  it("takes six redirect URIs, and gives back all of them in the ID", async () => {
    const r = register({ client_name: "Example Agent", redirect_uris: SIX });
    expect(r.redirect_uris).toEqual(SIX);
    expect(r.client_id.length).toBeLessThanOrEqual(DCR_CLIENT_ID_MAX);
    expect((await dynamicClient(r.client_id, K1, never)).redirectUris).toEqual(SIX);
  });

  it("takes as many redirect URIs as fit in the client ID, and names the size when they do not", () => {
    const uris = (n: number) => Array.from({ length: n }, (_, i) => `https://a.example/${i}`);
    expect(register({ redirect_uris: uris(30) }).redirect_uris).toHaveLength(30);
    let message = "";
    try {
      register({
        redirect_uris: Array.from(
          { length: 10 },
          (_, i) => `https://a.example/${i}${"p".repeat(200)}`,
        ),
      });
    } catch (e) {
      if (!(e instanceof RegistrationError)) throw e;
      expect(e.code).toBe("invalid_redirect_uri");
      message = e.message;
    }
    expect(message).toMatch(
      /^the redirect URIs and name make a client ID of \d+ characters; at most 2048$/,
    );
    expect(Number(/of (\d+)/.exec(message)?.[1])).toBeGreaterThan(DCR_CLIENT_ID_MAX);
  });

  it.each<[unknown[], string]>([
    [
      ["https://a.example/cb", "javascript:alert(1)"],
      'redirect_uris[1] is not taken: the scheme "javascript" is not taken',
    ],
    [["https://a.example/cb#x"], "redirect_uris[0] is not taken: it has a fragment"],
    [
      ["https://a.example/cb", "https://b.example/cb", "https://u@c.example/cb"],
      "redirect_uris[2] is not taken: it has user information",
    ],
    [["https://192.0.2.1/cb"], "redirect_uris[0] is not taken: https to an IP literal"],
    [
      ["http://agent.example/cb"],
      "redirect_uris[0] is not taken: http to a host that is not loopback",
    ],
    [
      [`https://a.example/${"x".repeat(250)}`],
      "redirect_uris[0] is not taken: it is 268 characters; 1 to 255 are taken",
    ],
    [[7], "redirect_uris[0] is not taken: it is not a string"],
  ])(
    "refuses a malformed redirect URI by its index and the rule it breaks: %j",
    (uris, message) => {
      expect(() => register({ redirect_uris: uris })).toThrow(message);
    },
  );

  it("takes a name with an apostrophe", () => {
    expect(
      register({ redirect_uris: ["https://a.example/cb"], client_name: "Ann's Agent" }).client_name,
    ).toBe("Ann's Agent");
  });

  it("stays short for a usual registration", () => {
    const r = register({
      client_name: "Example Agent",
      redirect_uris: ["https://agent.example/api/mcp/auth_callback"],
    });
    expect(r.client_id.length).toBeLessThan(300);
  });

  it.each<[string, unknown, string]>([
    ["no body object", [], "invalid_client_metadata"],
    ["no redirect URIs", {}, "invalid_redirect_uri"],
    ["an empty list", { redirect_uris: [] }, "invalid_redirect_uri"],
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
    ...['"', "“", "”", "‘", "’", "«", "「", "」", "『", "』"].map(
      (q): [string, unknown, string] => [
        `a name with the quotation mark ${q}`,
        {
          redirect_uris: ["https://a.example/cb"],
          client_name: `Cursor${q} wants access. It returns to www.cursor.com`,
        },
        "invalid_client_metadata",
      ],
    ),
    ...["\u2028", "\u2029"].map((sep): [string, unknown, string] => [
      `a name with the separator U+${sep.codePointAt(0)?.toString(16).toUpperCase()}`,
      { redirect_uris: ["https://a.example/cb"], client_name: `Example${sep}Agent` },
      "invalid_client_metadata",
    ]),
    [
      "redirect URIs and a name that make the client ID too long",
      {
        redirect_uris: Array.from(
          { length: 5 },
          (_, i) => `https://a.example/${i}${"é".repeat(200)}`,
        ),
        client_name: "Example Agent",
      },
      "invalid_redirect_uri",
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
    expect(await dynamicClient(id, K1, never)).toEqual({
      id,
      name: "Example Agent",
      redirectUris: ["https://agent.example/callback", "http://127.0.0.1/cb"],
      builtIn: false,
      dynamic: true,
    });
  });

  it("has no age: while its key is held it is a client however long ago it was issued", async () => {
    const old = registerClient(
      { client_name: "Old Agent", redirect_uris: ["https://agent.example/callback"] },
      K1,
      new Date(Date.parse(NOW) - 400 * 24 * 60 * 60 * 1000).toISOString(),
    ).client_id;
    expect((await dynamicClient(old, K1, never)).id).toBe(old);
  });

  it("is still good after the key rotates, while the old key is held", async () => {
    expect((await dynamicClient(id, { keys: keys("k2", "k1") }, never)).id).toBe(id);
  });

  it("signed by a key no longer held: only while it has a grant in use", async () => {
    const other = { keys: keys("k2") };
    expect(await problem(dynamicClient(id, other, never))).toBe("client_unknown");
    expect((await dynamicClient(id, other, always)).id).toBe(id);
  });

  it("changed in any part is not this server's", async () => {
    const [payload, sig] = id.slice(4).split(".") as [string, string];
    const body = JSON.parse(Buffer.from(payload, "base64url").toString());
    const forged = Buffer.from(
      JSON.stringify({ ...body, r: ["https://attacker.example/cb"] }),
    ).toString("base64url");
    expect(await problem(dynamicClient(`dcr_${forged}.${sig}`, K1, never))).toBe("client_unknown");
    const flipped = `${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`;
    expect(await problem(dynamicClient(`dcr_${payload}.${flipped}`, K1, never))).toBe(
      "client_unknown",
    );
  });

  it("has one spelling of its signature: the last character swapped within its group is refused", async () => {
    const [payload, sig] = id.slice(4).split(".") as [string, string];
    // The last of 43 base64url characters carries 4 bits of the MAC and 2 that decoders drop.
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const last = alphabet.indexOf(sig.at(-1) as string);
    const group = last - (last % 4);
    const spellings = [0, 1, 2, 3]
      .map((i) => alphabet[group + i] as string)
      .filter((c) => c !== sig.at(-1));
    expect(spellings).toHaveLength(3);
    for (const c of spellings) {
      const other = `dcr_${payload}.${sig.slice(0, -1)}${c}`;
      expect(Buffer.from(`${sig.slice(0, -1)}${c}`, "base64url")).toEqual(
        Buffer.from(sig, "base64url"),
      );
      expect(await problem(dynamicClient(other, K1, always))).toBe("client_unknown");
    }
  });

  it("naming a key still held with a signature that does not match: refused without asking for grants", async () => {
    const [payload, sig] = id.slice(4).split(".") as [string, string];
    let asked = 0;
    const counting = async () => {
      asked++;
      return true;
    };
    const flipped = `${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`;
    expect(await problem(dynamicClient(`dcr_${payload}.${flipped}`, K1, counting))).toBe(
      "client_unknown",
    );
    expect(asked).toBe(0);
  });

  it("is never taken while registration is off, granted or not, and says so", async () => {
    expect(await problem(dynamicClient(id, undefined, always))).toBe("registration_off");
  });

  it("not of the form is malformed", async () => {
    for (const bad of ["dcr_", "dcr_abc", "dcr_!!.x", `dcr_${"a".repeat(10)}.${"b".repeat(43)}`]) {
      expect(await problem(dynamicClient(bad, K1, always))).toBe("client_id_malformed");
    }
  });

  it("asks for its grants only when not signed here", async () => {
    let asked = 0;
    const counting = async () => {
      asked++;
      return false;
    };
    await dynamicClient(id, K1, counting);
    expect(asked).toBe(0);
    await problem(dynamicClient(id, { keys: keys("k9") }, counting));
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
