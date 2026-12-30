// The form email addresses are compared in, and the masked one (12-artifacts/06-sharing §1, §4).
// Fictional addresses.

import { describe, expect, it } from "vitest";
import { comparableEmail, maskedEmail } from "./email-address.ts";

describe("the form an address is compared in", () => {
  it("lowercases ASCII letters, puts the domain in ASCII, and composes the rest", () => {
    for (const [given, form] of [
      ["Lin@Example.COM", "lin@example.com"],
      ["lin@例子.example", "lin@xn--fsqu00a.example"],
      ["lin@XN--FSQU00A.example", "lin@xn--fsqu00a.example"],
      ["zoe\u0308@example.com", "zo\u00eb@example.com"],
      ["J\u030c@example.com", "\u01f0@example.com"],
      ["O'Lin_1@mail.example.com", "o'lin_1@mail.example.com"],
    ] as const) {
      expect(comparableEmail(given)).toBe(form);
      // The form is its own form: what is kept can be compared again.
      expect(comparableEmail(form)).toBe(form);
    }
  });

  it("keeps apart what may be two people", () => {
    const forms = ["lin@example.com", "l.in@example.com", "lin+a@example.com", "É@example.com"];
    expect(new Set([...forms, "é@example.com"].map(comparableEmail)).size).toBe(5);
  });

  it("refuses what is no address", () => {
    for (const x of [
      undefined,
      7,
      "",
      "lin",
      "@example.com",
      "lin@",
      "lin@example",
      "lin@127.0.0.1",
      "lin@1.2",
      "lin@[::1]",
      "lin@example.com:80",
      "lin@example.com/x",
      "lin@exa%6dple.com",
      "lin@-a.example",
      "lin@a..example",
      "a@b@example.com",
      "li n@example.com",
      " lin@example.com",
      "lin@example.com\n",
      "li\u0000n@example.com",
      "li\u202en@example.com",
      `${"a".repeat(250)}@example.com`,
    ])
      expect(comparableEmail(x), JSON.stringify(x)).toBeUndefined();
  });
});

describe("the masked address", () => {
  it("leaves two characters before the @, one of a short one, and the domain", () => {
    for (const [address, shown] of [
      ["lin@example.com", "li***@example.com"],
      ["li@example.com", "l***@example.com"],
      ["l@example.com", "l***@example.com"],
      ["\u{20000}\u{20001}\u{20002}@example.com", "\u{20000}\u{20001}***@example.com"],
      ["\u{20000}@example.com", "\u{20000}***@example.com"],
    ] as const)
      expect(maskedEmail(address)).toBe(shown);
  });
});
