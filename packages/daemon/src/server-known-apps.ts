// The apps the authorization page shows by name and icon (`SAVESLOT_KNOWN_APPS`; 05-surfaces §15
// «Apps the deployment knows»): the file is read and checked when the server starts, and a list it cannot use
// refuses the start, so a deployment never runs with part of it.

import { readFile } from "node:fs/promises";
import { type KnownApps, KnownAppsInvalid, parseKnownApps } from "@fluxvita/saveslot-server";
import type { ServerConfig } from "./server-config.ts";

/** The list cannot be read or used; the message names the file or the entry, never its content. */
export class KnownAppsRefused extends Error {
  override readonly name = "KnownAppsRefused";
}

/** The list, or undefined when `SAVESLOT_KNOWN_APPS` is not set. */
export async function readKnownApps(config: ServerConfig): Promise<KnownApps | undefined> {
  const file = config.knownAppsFile;
  if (file === undefined) return undefined;
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new KnownAppsRefused(`${file} cannot be read`);
  }
  try {
    return parseKnownApps(text);
  } catch (e) {
    if (e instanceof KnownAppsInvalid) throw new KnownAppsRefused(`${file}: ${e.message}`);
    throw e;
  }
}
