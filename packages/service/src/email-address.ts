// The email addresses Artifacts are shared by (12-artifacts/06-sharing §1): the one form they are
// kept and compared in, and what the person a share is given to sees of its owner's.

import { domainToASCII } from "node:url";

/** The longest address taken, in bytes (RFC 5321 §4.5.3.1.3, without the angle brackets). */
const ADDRESS_MAX = 254;
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
/** Two labels or more, the last not all digits: a name, not a number or an IP address. */
const DOMAIN = new RegExp(`^(?:${LABEL}\\.)+(?![0-9]+$)${LABEL}$`);
/** Of a domain as given: nothing a URL's host would be read, decoded or cut by. */
const NOT_IN_A_DOMAIN = /[\s%/\\:?#[\]@]/u;

/**
 * An address in the form it is kept and compared in; undefined when it has none. The domain is in
 * ASCII (IDNA), the part before `@` in Unicode NFC, and the ASCII letters of both in lowercase.
 * Dots and what follows a `+` stay: two addresses taken for one would let the wrong person in.
 */
export function comparableEmail(given: unknown): string | undefined {
  if (typeof given !== "string" || Buffer.byteLength(given, "utf8") > ADDRESS_MAX) return undefined;
  const at = given.lastIndexOf("@");
  const local = given.slice(0, Math.max(at, 0)).normalize("NFC");
  const domain = given.slice(at + 1);
  if (local === "" || /[\s@\p{C}]/u.test(local) || NOT_IN_A_DOMAIN.test(domain)) return undefined;
  const ascii = domainToASCII(domain).toLowerCase();
  if (!DOMAIN.test(ascii)) return undefined;
  // Composed once more: a letter in lowercase may compose where its capital does not.
  const lower = local.replace(/[A-Z]/g, (c) => c.toLowerCase()).normalize("NFC");
  const address = `${lower}@${ascii}`;
  return Buffer.byteLength(address, "utf8") > ADDRESS_MAX ? undefined : address;
}

/**
 * An address (`comparableEmail`) as the people it shares with see it (06-sharing §4): the first two
 * characters before the `@`, one when there are fewer than three, `***`, and the domain.
 * Characters are Unicode code points, never half of one.
 */
export function maskedEmail(address: string): string {
  const at = address.lastIndexOf("@");
  const local = [...address.slice(0, at)];
  return `${local.slice(0, local.length < 3 ? 1 : 2).join("")}***${address.slice(at)}`;
}
