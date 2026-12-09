// The provider of linked tables the server talks to (`SAVESLOT_LINKED_PROVIDER_URL` and
// `SAVESLOT_LINKED_PROVIDER_KEY_FILE`; 02-architecture §4 «外部只读表的提供方»): the key is read when
// the server starts, and a key it cannot use refuses the start. In this version one provider, named
// `channels`.

import { readFile } from "node:fs/promises";
import { CHANNELS_PROVIDER, HttpLinkedProvider } from "@fluxvita/saveslot-service";
import type { ServerConfig } from "./server-config.ts";

/** The provider's name, as a linked table's `link.provider` gives it. */
export const LINKED_PROVIDER_NAME = CHANNELS_PROVIDER;

/**
 * The key cannot be read, is empty, or is not a valid header value; the message names the file,
 * never its content.
 */
export class LinkedKeyRefused extends Error {
  override readonly name = "LinkedKeyRefused";
}

/** The providers, or undefined when none is configured. */
export async function readLinkedProvider(
  config: ServerConfig,
  o: { readonly fetch?: typeof fetch } = {},
): Promise<((name: string) => HttpLinkedProvider | undefined) | undefined> {
  const at = config.linkedProvider;
  if (at === undefined) return undefined;
  let key: string;
  try {
    // One line ending at the end of the file is the file's, not the key's.
    key = (await readFile(at.keyFile, "utf8")).replace(/\r?\n$/, "");
  } catch {
    throw new LinkedKeyRefused(`${at.keyFile} cannot be read`);
  }
  if (key === "") throw new LinkedKeyRefused(`${at.keyFile} is empty`);
  // Sent as `Authorization: Bearer <key>`: visible ASCII only (0x21–0x7E), else every request
  // would fail building its headers, a misconfiguration seen by callers as a provider not reached.
  if (!/^[\x21-\x7E]+$/.test(key))
    throw new LinkedKeyRefused(`${at.keyFile} is not a valid header value`);
  const provider = new HttpLinkedProvider({
    url: at.url,
    key,
    ...(o.fetch !== undefined ? { fetch: o.fetch } : {}),
  });
  return (name: string) => (name === LINKED_PROVIDER_NAME ? provider : undefined);
}
