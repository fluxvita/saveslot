// The provider of linked tables the server talks to (`SAVESLOT_LINKED_PROVIDER_URL` and
// `SAVESLOT_LINKED_PROVIDER_KEY_FILE`; 02-architecture §4 «A provider of linked tables»): the key is read when
// the server starts, and a key it cannot use refuses the start. In this version one provider, named
// `channels`.

import {
  CHANNELS_PROVIDER,
  HttpLinkedProvider,
  type LinkedProviders,
  linkedProviders,
  readSecretFile,
  SecretFileError,
} from "@fluxvita/saveslot-service";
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
): Promise<LinkedProviders | undefined> {
  const at = config.linkedProvider;
  return at === undefined ? undefined : await linkedProviderAt(at, o);
}

/**
 * The provider at `url`, its key read from `keyFile`: the server's, and an evaluation run's in
 * local mode (`saveslot start --eval-linked-provider`, 02-architecture §11). Throws
 * `LinkedKeyRefused` for a key it cannot use.
 */
export async function linkedProviderAt(
  at: { readonly url: string; readonly keyFile: string },
  o: { readonly fetch?: typeof fetch } = {},
): Promise<LinkedProviders> {
  let key: string;
  try {
    // As every secret file of the server (06-cli «Server mode configuration»): a regular file, open to no
    // one but its owner's group, read without waiting on a pipe. One line ending at the end of the
    // file is the file's, not the key's.
    key = (await readSecretFile(at.keyFile)).replace(/\r?\n$/, "");
  } catch (e) {
    if (e instanceof SecretFileError)
      throw new LinkedKeyRefused(
        e.code === "open_to_others"
          ? `${at.keyFile} is open to others`
          : e.code === "not_a_file"
            ? `${at.keyFile} is not a file`
            : `${at.keyFile} cannot be read`,
      );
    throw e;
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
  return linkedProviders({ [LINKED_PROVIDER_NAME]: provider });
}
