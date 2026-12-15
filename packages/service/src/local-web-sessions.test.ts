// The web viewer's local codes and tokens (13-web-viewer/03-local-access §2), in memory: a code
// lasts 60 seconds and is redeemed once; a second redemption voids the token the first gave; a
// token lasts 12 hours; what expired is forgotten.

import { describe, expect, it } from "vitest";
import { LocalWebSessions } from "./local-web-sessions.ts";
import { WebCodeError } from "./web-sessions.ts";

const T0 = "2026-01-01T00:00:00.000Z";
/** The hash of the user session the codes are issued to. */
const S = "a".repeat(64);
const at = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();

const refusal = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof WebCodeError) return [e.code, e.reason];
    throw e;
  }
  return "redeemed";
};

describe("LocalWebSessions", () => {
  it("a code: 256 bits, valid 60 seconds; redeemed at 59.999 s, expired at 60 s", () => {
    const s = new LocalWebSessions();
    const a = s.issueCode(T0, S);
    expect(a.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.expiresAt).toBe(at(60_000));
    expect(refusal(() => s.redeem(a.code, at(59_999)))).toBe("redeemed");
    const b = s.issueCode(T0, S);
    expect(refusal(() => s.redeem(b.code, at(60_000)))).toEqual(["code_invalid", "expired"]);
  });

  it("an unknown code: code_invalid, unknown", () => {
    const s = new LocalWebSessions();
    s.issueCode(T0, S);
    expect(refusal(() => s.redeem("x", T0))).toEqual(["code_invalid", "unknown"]);
  });

  it("redeemed twice: code_used, the first token voided; an expired code redeemed already is code_used too", () => {
    const s = new LocalWebSessions();
    const { code } = s.issueCode(T0, S);
    const { token, expiresAt } = s.redeem(code, at(1000));
    expect(expiresAt).toBe(at(1000 + 12 * 3600_000));
    expect(s.tokenState(token, at(2000))).toEqual({ expiresAt, session: S });
    expect(refusal(() => s.redeem(code, at(120_000)))).toEqual(["code_used", undefined]);
    expect(s.tokenState(token, at(120_001))).toBeUndefined();
  });

  it("a token: current until its 12 hours, then expired, then forgotten", () => {
    const s = new LocalWebSessions();
    const { token, expiresAt } = s.redeem(s.issueCode(T0, S).code, T0);
    expect(s.tokenState(token, at(12 * 3600_000 - 1))).toEqual({ expiresAt, session: S });
    expect(s.tokenState(token, at(12 * 3600_000))).toBe("expired");
    // Swept at the next issue: unknown from then on.
    s.issueCode(at(12 * 3600_000), S);
    expect(s.tokenState(token, at(12 * 3600_000))).toBeUndefined();
  });

  it("a redeemed code is kept while its token lasts, so a late second redemption still voids it", () => {
    const s = new LocalWebSessions();
    const { code } = s.issueCode(T0, S);
    const { token } = s.redeem(code, T0);
    s.issueCode(at(3600_000), S);
    expect(refusal(() => s.redeem(code, at(3600_000)))).toEqual(["code_used", undefined]);
    expect(s.tokenState(token, at(3600_000))).toBeUndefined();
  });

  it("a token carries the user session its code was issued to", () => {
    const s = new LocalWebSessions();
    const { token } = s.redeem(s.issueCode(T0, "b".repeat(64)).code, T0);
    expect(s.tokenState(token, T0)).toMatchObject({ session: "b".repeat(64) });
  });

  it("clear: every code and token gone, as at a restart", () => {
    const s = new LocalWebSessions();
    const { token } = s.redeem(s.issueCode(T0, S).code, T0);
    const { code } = s.issueCode(T0, S);
    s.clear();
    expect(s.tokenState(token, T0)).toBeUndefined();
    expect(refusal(() => s.redeem(code, T0))).toEqual(["code_invalid", "unknown"]);
  });

  it("an expired code is still told expired, and a used one used, for 12 hours past expiry; then unknown", () => {
    const s = new LocalWebSessions();
    const late = s.issueCode(T0, S).code;
    const used = s.issueCode(T0, S).code;
    s.void(s.redeem(used, T0).token);
    // Swept by a new code, past their 60 seconds: their hashes stay.
    s.issueCode(at(61_000), S);
    expect(refusal(() => s.redeem(late, at(61_000)))).toEqual(["code_invalid", "expired"]);
    expect(refusal(() => s.redeem(used, at(61_000)))).toEqual(["code_used", undefined]);
    s.issueCode(at(60_000 + 12 * 3600_000), S);
    expect(refusal(() => s.redeem(late, at(60_000 + 12 * 3600_000)))).toEqual([
      "code_invalid",
      "unknown",
    ]);
  });

  it("void: that token only", () => {
    const s = new LocalWebSessions();
    const a = s.redeem(s.issueCode(T0, S).code, T0).token;
    const b = s.redeem(s.issueCode(T0, S).code, T0).token;
    s.void(a);
    expect(s.tokenState(a, T0)).toBeUndefined();
    expect(s.tokenState(b, T0)).not.toBeUndefined();
  });

  it("codes and tokens differ each time", () => {
    const s = new LocalWebSessions();
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const { code } = s.issueCode(T0, S);
      seen.add(code);
      seen.add(s.redeem(code, T0).token);
    }
    expect(seen.size).toBe(100);
  });
});
