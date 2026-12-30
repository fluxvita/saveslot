// An identity assertion of the external login verified (02-architecture §12): one good assertion
// for each purpose, then each way one is refused, one case each — a wrong signature, another `alg`,
// an unknown `kid`, `crit`, the wrong `iss` or `aud`, expired, valid too long, issued in the
// future, `sub` too long or with a control character, a purpose used in the other's place, a
// `nonce` of another login, a browser's source address that is not one bare address, a logout token
// in an assertion's place, and what is not an assertion at all. Then a logout token: taken with and
// without a session, refused on the shared checks and on each of its own. Then a client token:
// taken with its state, refused on the shared checks, and no kind passing for another. Fictional
// accounts.

import { describe, expect, it } from "vitest";
import {
  BACKCHANNEL_LOGOUT,
  GOOD_HEADER,
  goodClaims,
  goodClientClaims,
  goodLogoutClaims,
  LOGOUT_HEADER,
  OTHER_KEY,
  signAssertion,
  TEST_AUDIENCE,
  TEST_ISSUER,
  TEST_KEY,
} from "./external-assertion.fixture.ts";
import {
  ASSERTION_MAX,
  type AssertionRefusal,
  assertionKeys,
  type Purpose,
  verifyAssertion,
  verifyClientToken,
  verifyLogoutToken,
} from "./external-assertion.ts";

const NOW = Date.parse("2026-11-20T10:00:00.000Z");
const keys = assertionKeys([TEST_KEY.public]);

const check = (token: string, purpose: Purpose = "authorize", nonce: string | undefined = "st") =>
  verifyAssertion(token, {
    keys,
    issuer: TEST_ISSUER,
    audience: TEST_AUDIENCE,
    now: NOW,
    purpose,
    ...(nonce === undefined ? {} : { nonce }),
  });

const refusal = (r: ReturnType<typeof check>): AssertionRefusal | "taken" =>
  "refused" in r ? r.refused : "taken";

/** An authorize assertion for state `st`, changed by `edit`. */
const authorize = (
  edit: (c: Record<string, unknown>) => Record<string, unknown> = (c) => c,
  header: Record<string, unknown> = GOOD_HEADER,
) => signAssertion(header, edit(goodClaims(NOW, { purpose: "authorize", nonce: "st" })));

describe("an identity assertion", () => {
  it("of the login's return is taken, with its account, session, jti, expiry and name", () => {
    const r = check(authorize((c) => ({ ...c, name: "Ada L." })));
    expect(r).toMatchObject({ subject: "acct_1", sid: "sess_1", name: "Ada L." });
    expect("jti" in r && r.exp - Math.floor(NOW / 1000)).toBe(60);
    expect("jti" in r && r.iat).toBe(Math.floor(NOW / 1000));
  });

  it("gives an address only when it says it is verified, and is taken without one it can read", () => {
    const at = (more: object) => {
      const r = check(authorize((c) => ({ ...c, ...more })));
      return "refused" in r ? r.refused : r.email;
    };
    expect(at({ email: "Lin@Example.com", email_verified: true })).toBe("lin@example.com");
    for (const more of [
      { email: "lin@example.com" },
      ...[false, "true", 1, null].map((v) => ({ email: "lin@example.com", email_verified: v })),
      { email_verified: true },
      ...["lin", "", 7, null, ["lin@example.com"]].map((email) => ({
        email,
        email_verified: true,
      })),
    ])
      expect(at(more), JSON.stringify(more)).toBeUndefined();
  });

  it("for a session is taken without a nonce", () => {
    const t = signAssertion(GOOD_HEADER, goodClaims(NOW, { purpose: "session" }));
    expect(refusal(check(t, "session", undefined))).toBe("taken");
  });

  it("signed by a key not configured, or changed after signing, is refused", () => {
    expect(
      refusal(
        check(
          signAssertion(
            GOOD_HEADER,
            goodClaims(NOW, { purpose: "authorize", nonce: "st" }),
            OTHER_KEY,
          ),
        ),
      ),
    ).toBe("signature");
    const [h, p, s] = authorize().split(".") as [string, string, string];
    const other = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url").toString()), sub: "acct_2" }),
    ).toString("base64url");
    expect(refusal(check(`${h}.${other}.${s}`))).toBe("signature");
  });

  it("with another alg, none included, or with crit, is refused", () => {
    for (const alg of ["none", "HS256", "RS256", "ES256", "eddsa"]) {
      expect(refusal(check(authorize(undefined, { ...GOOD_HEADER, alg })))).toBe("alg");
    }
    expect(refusal(check(authorize(undefined, { ...GOOD_HEADER, crit: ["exp"] })))).toBe("alg");
  });

  it("naming a key not configured, or none, is refused", () => {
    expect(refusal(check(authorize(undefined, { ...GOOD_HEADER, kid: OTHER_KEY.kid })))).toBe(
      "kid",
    );
    expect(refusal(check(authorize(undefined, { alg: "EdDSA" })))).toBe("kid");
  });

  it("from another issuer, or for another audience, is refused", () => {
    expect(refusal(check(authorize((c) => ({ ...c, iss: "https://evil.example" }))))).toBe("iss");
    expect(refusal(check(authorize((c) => ({ ...c, aud: "https://other.example" }))))).toBe("aud");
    expect(refusal(check(authorize((c) => ({ ...c, aud: [TEST_AUDIENCE, "x"] }))))).toBe("aud");
    expect(refusal(check(authorize((c) => ({ ...c, aud: [TEST_AUDIENCE] }))))).toBe("taken");
  });

  it("expired, valid for longer than 120 s, or issued more than 30 s ahead, is refused", () => {
    const now = Math.floor(NOW / 1000);
    expect(refusal(check(authorize((c) => ({ ...c, iat: now - 60, exp: now }))))).toBe("expired");
    expect(refusal(check(authorize((c) => ({ ...c, iat: now, exp: now + 121 }))))).toBe("lifetime");
    expect(refusal(check(authorize((c) => ({ ...c, iat: now, exp: now + 120 }))))).toBe("taken");
    expect(refusal(check(authorize((c) => ({ ...c, iat: now + 31, exp: now + 90 }))))).toBe(
      "not_yet",
    );
    expect(refusal(check(authorize((c) => ({ ...c, iat: now + 30, exp: now + 90 }))))).toBe(
      "taken",
    );
  });

  it("not valid before a time more than 30 s ahead, or with an nbf that is not a time, is refused", () => {
    const now = Math.floor(NOW / 1000);
    expect(refusal(check(authorize((c) => ({ ...c, nbf: now + 31 }))))).toBe("not_yet");
    expect(refusal(check(authorize((c) => ({ ...c, nbf: now + 30 }))))).toBe("taken");
    expect(refusal(check(authorize((c) => ({ ...c, nbf: now - 60 }))))).toBe("taken");
    expect(refusal(check(authorize((c) => ({ ...c, nbf: String(now) }))))).toBe("malformed");
  });

  it("with an account ID too long, empty or with a control character, is refused", () => {
    expect(refusal(check(authorize((c) => ({ ...c, sub: "a".repeat(129) }))))).toBe("sub");
    expect(refusal(check(authorize((c) => ({ ...c, sub: "a".repeat(128) }))))).toBe("taken");
    expect(refusal(check(authorize((c) => ({ ...c, sub: "" }))))).toBe("sub");
    expect(refusal(check(authorize((c) => ({ ...c, sub: "a\nb" }))))).toBe("sub");
    expect(refusal(check(authorize((c) => ({ ...c, sub: 7 }))))).toBe("sub");
    expect(refusal(check(authorize((c) => ({ ...c, name: "n".repeat(129) }))))).toBe("name");
  });

  it("without a jti is refused", () => {
    expect(refusal(check(authorize(({ jti: _, ...c }) => c)))).toBe("jti");
  });

  it("without a platform session ID, or with one too long, empty or not text, is refused", () => {
    expect(refusal(check(authorize(({ sid: _, ...c }) => c)))).toBe("sid");
    expect(refusal(check(authorize((c) => ({ ...c, sid: "s".repeat(129) }))))).toBe("sid");
    expect(refusal(check(authorize((c) => ({ ...c, sid: "" }))))).toBe("sid");
    expect(refusal(check(authorize((c) => ({ ...c, sid: 7 }))))).toBe("sid");
  });

  it("with the browser's source address, a single IPv4 or IPv6 one, is taken with it", () => {
    const source = (v: unknown) => {
      const r = check(authorize((c) => ({ ...c, source_address: v })));
      return "refused" in r ? r.refused : r.source;
    };
    expect(source("203.0.113.5")).toBe("203.0.113.5");
    expect(source("2001:DB8:0:0::1")).toBe("2001:db8::1");
    expect(source("::ffff:203.0.113.5")).toBe("203.0.113.5");
    const s = signAssertion(GOOD_HEADER, {
      ...goodClaims(NOW, { purpose: "session" }),
      source_address: "198.51.100.9",
    });
    expect(check(s, "session", undefined)).toMatchObject({ source: "198.51.100.9" });
    // Without it, none: the request's own source is counted.
    const none = check(authorize());
    expect("refused" in none || none.source).toBeUndefined();
  });

  it("with a source address that is not a single bare address is refused", () => {
    const bad: unknown[] = [
      "",
      "203.0.113.5:443",
      "[2001:db8::1]",
      "[2001:db8::1]:443",
      "fe80::1%eth0",
      "203.0.113.0/24",
      "2001:db8::/64",
      " 203.0.113.5",
      "203.0.113.5 ",
      "256.1.1.1",
      "203.0.113",
      "example.com",
      "203.0.113.5, 198.51.100.9",
      7,
      null,
      ["203.0.113.5"],
      { address: "203.0.113.5" },
    ];
    for (const v of bad) {
      expect([v, refusal(check(authorize((c) => ({ ...c, source_address: v }))))]).toEqual([
        v,
        "source_address",
      ]);
    }
  });

  it("with the person's last interactive sign-in, up to when it was issued, is taken with it", () => {
    const iat = Math.floor(NOW / 1000);
    const at = (v: unknown) => {
      const r = check(authorize((c) => ({ ...c, auth_time: v })));
      return "refused" in r ? r.refused : r.authTime;
    };
    expect([iat, iat - 1, iat - 86_400 * 30, 0].map(at)).toEqual([
      iat,
      iat - 1,
      iat - 86_400 * 30,
      0,
    ]);
    // Later than `iat`, by a second even; not whole seconds; not a number.
    const bad = [iat + 1, iat - 0.5, -1, String(iat), null, [iat], true];
    expect(bad.map(at)).toEqual(bad.map(() => "auth_time"));
    expect(check(authorize())).not.toHaveProperty("authTime");
  });

  it("of one purpose is refused where the other is taken", () => {
    const session = signAssertion(GOOD_HEADER, goodClaims(NOW, { purpose: "session" }));
    expect(refusal(check(session, "authorize"))).toBe("purpose");
    expect(refusal(check(authorize(), "session", undefined))).toBe("purpose");
  });

  it("answering another login's state is refused", () => {
    expect(refusal(check(authorize(), "authorize", "another state"))).toBe("nonce");
    expect(refusal(check(authorize(({ nonce: _, ...c }) => c)))).toBe("nonce");
  });

  it("that is not an assertion at all, or too long to read, is refused", () => {
    for (const t of ["", "a.b", "a.b.c.d", "!!.??.**", "e30.e30.e30"]) {
      expect(["malformed", "kid", "alg"]).toContain(refusal(check(t)));
    }
    expect(refusal(check(`${authorize()}${"A".repeat(ASSERTION_MAX)}`))).toBe("malformed");
  });

  it("that is a logout token, by its typ or by an events claim, is refused", () => {
    expect(refusal(check(authorize(undefined, LOGOUT_HEADER)))).toBe("logout");
    expect(refusal(check(authorize((c) => ({ ...c, events: { [BACKCHANNEL_LOGOUT]: {} } }))))).toBe(
      "logout",
    );
    expect(refusal(check(authorize((c) => ({ ...c, events: {} }))))).toBe("logout");
    // A logout token itself, sent where an assertion is taken.
    expect(refusal(check(signAssertion(LOGOUT_HEADER, goodLogoutClaims(NOW))))).toBe("logout");
  });

  it("takes keys only as Ed25519 public keys, each with a kid of its own", () => {
    expect(() => assertionKeys([])).toThrow();
    expect(() => assertionKeys([{ ...TEST_KEY.public, kid: undefined }])).toThrow();
    expect(() => assertionKeys([TEST_KEY.public, TEST_KEY.public])).toThrow();
    expect(() => assertionKeys([{ ...TEST_KEY.public, d: TEST_KEY.d }])).toThrow();
    expect(() => assertionKeys([{ kty: "EC", crv: "P-256", x: "x", y: "y", kid: "k" }])).toThrow();
  });
});

const checkLogout = (token: string) =>
  verifyLogoutToken(token, { keys, issuer: TEST_ISSUER, audience: TEST_AUDIENCE, now: NOW });

const logoutRefusal = (r: ReturnType<typeof checkLogout>): AssertionRefusal | "taken" =>
  "refused" in r ? r.refused : "taken";

/** A logout token for `acct_1`'s session `sess_1`, changed by `edit`. */
const logout = (
  edit: (c: Record<string, unknown>) => Record<string, unknown> = (c) => c,
  header: Record<string, unknown> = LOGOUT_HEADER,
) => signAssertion(header, edit(goodLogoutClaims(NOW, { sid: "sess_1" })));

// A logout token (02-architecture §12 «The logout token»): the checks it shares with an assertion, then its
// own: `typ`, `events`, `sub` required, `sid` optional, no `nonce` or `purpose`.
describe("a logout token", () => {
  it("is taken with its account, session, jti, iat and expiry; without a session, for the account", () => {
    const now = Math.floor(NOW / 1000);
    expect(checkLogout(logout())).toEqual({
      subject: "acct_1",
      sid: "sess_1",
      jti: expect.stringMatching(/^logout-/),
      iat: now,
      exp: now + 60,
    });
    const r = checkLogout(signAssertion(LOGOUT_HEADER, goodLogoutClaims(NOW)));
    expect(r).toMatchObject({ subject: "acct_1" });
    expect(r).not.toHaveProperty("sid");
  });

  it("fails the checks it shares with an assertion as an assertion does", () => {
    const now = Math.floor(NOW / 1000);
    expect(
      logoutRefusal(checkLogout(signAssertion(LOGOUT_HEADER, goodLogoutClaims(NOW), OTHER_KEY))),
    ).toBe("signature");
    expect(logoutRefusal(checkLogout(logout(undefined, { ...LOGOUT_HEADER, alg: "none" })))).toBe(
      "alg",
    );
    expect(logoutRefusal(checkLogout(logout(undefined, { ...LOGOUT_HEADER, crit: ["exp"] })))).toBe(
      "alg",
    );
    expect(logoutRefusal(checkLogout(logout((c) => ({ ...c, iss: "https://evil.example" }))))).toBe(
      "iss",
    );
    expect(
      logoutRefusal(checkLogout(logout((c) => ({ ...c, aud: "https://other.example" })))),
    ).toBe("aud");
    expect(logoutRefusal(checkLogout(logout((c) => ({ ...c, iat: now - 60, exp: now }))))).toBe(
      "expired",
    );
    expect(logoutRefusal(checkLogout(logout((c) => ({ ...c, iat: now, exp: now + 121 }))))).toBe(
      "lifetime",
    );
    expect(logoutRefusal(checkLogout(logout((c) => ({ ...c, nbf: now + 31 }))))).toBe("not_yet");
    expect(logoutRefusal(checkLogout(logout(({ jti: _, ...c }) => c)))).toBe("jti");
    expect(logoutRefusal(checkLogout(`${logout()}${"A".repeat(ASSERTION_MAX)}`))).toBe("malformed");
  });

  it("without typ logout+jwt is refused: an assertion is not one", () => {
    expect(logoutRefusal(checkLogout(logout(undefined, GOOD_HEADER)))).toBe("typ");
    expect(
      logoutRefusal(checkLogout(logout(undefined, { alg: "EdDSA", kid: LOGOUT_HEADER.kid }))),
    ).toBe("typ");
    const assertion = signAssertion(GOOD_HEADER, goodClaims(NOW, { purpose: "session" }));
    expect(logoutRefusal(checkLogout(assertion))).toBe("typ");
  });

  it("without exactly the back-channel logout event, its value an object, is refused", () => {
    expect(logoutRefusal(checkLogout(logout(({ events: _, ...c }) => c)))).toBe("events");
    expect(logoutRefusal(checkLogout(logout((c) => ({ ...c, events: {} }))))).toBe("events");
    expect(
      logoutRefusal(
        checkLogout(logout((c) => ({ ...c, events: { [BACKCHANNEL_LOGOUT]: {}, other: {} } }))),
      ),
    ).toBe("events");
    for (const v of [true, "x", null, []]) {
      expect(
        logoutRefusal(checkLogout(logout((c) => ({ ...c, events: { [BACKCHANNEL_LOGOUT]: v } })))),
      ).toBe("events");
    }
    expect(
      logoutRefusal(checkLogout(logout((c) => ({ ...c, events: [BACKCHANNEL_LOGOUT] })))),
    ).toBe("events");
  });

  it("without an account, or with an account or session not of the shape, is refused", () => {
    expect(logoutRefusal(checkLogout(logout(({ sub: _, ...c }) => c)))).toBe("sub");
    expect(logoutRefusal(checkLogout(logout((c) => ({ ...c, sub: "a".repeat(129) }))))).toBe("sub");
    expect(logoutRefusal(checkLogout(logout((c) => ({ ...c, sid: "" }))))).toBe("sid");
    expect(logoutRefusal(checkLogout(logout((c) => ({ ...c, sid: "s\u0000" }))))).toBe("sid");
  });

  it("with a nonce or a purpose is refused", () => {
    expect(logoutRefusal(checkLogout(logout((c) => ({ ...c, nonce: "st" }))))).toBe("nonce");
    expect(logoutRefusal(checkLogout(logout((c) => ({ ...c, purpose: "session" }))))).toBe(
      "purpose",
    );
  });
});

const checkClient = (token: string) =>
  verifyClientToken(token, { keys, issuer: TEST_ISSUER, audience: TEST_AUDIENCE, now: NOW });

const clientRefusal = (r: ReturnType<typeof checkClient>): AssertionRefusal | "taken" =>
  "refused" in r ? r.refused : "taken";

/** A client token asking about state `st`, changed by `edit`. */
const client = (
  edit: (c: Record<string, unknown>) => Record<string, unknown> = (c) => c,
  header: Record<string, unknown> = GOOD_HEADER,
) => signAssertion(header, edit(goodClientClaims(NOW, "st")));

// A client token (02-architecture §12 «The client token»): the checks it shares with an assertion, then
// purpose `client`, the state as `nonce`, a `jti`; no account read.
describe("a client token", () => {
  it("is taken with its state, jti and expiry, naming no account", () => {
    expect(checkClient(client())).toEqual({
      state: "st",
      jti: expect.stringMatching(/^client-/),
      exp: Math.floor(NOW / 1000) + 60,
    });
    expect(clientRefusal(checkClient(client((c) => ({ ...c, sub: "acct_1", sid: "s" }))))).toBe(
      "taken",
    );
  });

  it("fails the checks it shares with an assertion as an assertion does", () => {
    const now = Math.floor(NOW / 1000);
    expect(
      clientRefusal(
        checkClient(signAssertion(GOOD_HEADER, goodClientClaims(NOW, "st"), OTHER_KEY)),
      ),
    ).toBe("signature");
    expect(clientRefusal(checkClient(client((c) => ({ ...c, iss: "https://evil.example" }))))).toBe(
      "iss",
    );
    expect(
      clientRefusal(checkClient(client((c) => ({ ...c, aud: "https://other.example" })))),
    ).toBe("aud");
    expect(clientRefusal(checkClient(client((c) => ({ ...c, iat: now - 60, exp: now }))))).toBe(
      "expired",
    );
    expect(clientRefusal(checkClient(client((c) => ({ ...c, iat: now, exp: now + 121 }))))).toBe(
      "lifetime",
    );
  });

  it("without a jti, or without a state of the shape, is refused", () => {
    expect(clientRefusal(checkClient(client(({ jti: _, ...c }) => c)))).toBe("jti");
    expect(clientRefusal(checkClient(client(({ nonce: _, ...c }) => c)))).toBe("nonce");
    expect(clientRefusal(checkClient(client((c) => ({ ...c, nonce: "" }))))).toBe("nonce");
    expect(clientRefusal(checkClient(client((c) => ({ ...c, nonce: "a".repeat(129) }))))).toBe(
      "nonce",
    );
  });

  it("is no assertion or logout token, and neither of them is one", () => {
    expect(clientRefusal(checkClient(authorize()))).toBe("purpose");
    expect(
      clientRefusal(
        checkClient(signAssertion(GOOD_HEADER, goodClaims(NOW, { purpose: "session" }))),
      ),
    ).toBe("purpose");
    expect(clientRefusal(checkClient(logout()))).toBe("logout");
    expect(clientRefusal(checkClient(client(undefined, LOGOUT_HEADER)))).toBe("logout");
    expect(refusal(check(client(), "authorize"))).toBe("sub");
    expect(
      refusal(
        check(
          client((c) => ({ ...c, sub: "acct_1", sid: "s" })),
          "authorize",
        ),
      ),
    ).toBe("purpose");
    expect(logoutRefusal(checkLogout(client()))).toBe("typ");
  });
});
