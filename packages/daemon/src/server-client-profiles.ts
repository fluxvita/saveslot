// The client profiles (`SAVESLOT_CLIENT_PROFILES`; 05-surfaces §15 «客户端配置»): the file is read and
// checked when the server starts, and a setting it cannot use refuses the start, so a deployment
// never runs with part of it.

import { readFile } from "node:fs/promises";
import {
  type ClientProfiles,
  ClientProfilesInvalid,
  parseClientProfiles,
} from "@fluxvita/saveslot-service";
import type { ServerConfig } from "./server-config.ts";

/** The setting cannot be read or used; the message names the file or the entry, never its content. */
export class ClientProfilesRefused extends Error {
  override readonly name = "ClientProfilesRefused";
}

/** The profiles, or undefined when `SAVESLOT_CLIENT_PROFILES` is not set. */
export async function readClientProfiles(
  config: ServerConfig,
): Promise<ClientProfiles | undefined> {
  const file = config.clientProfilesFile;
  if (file === undefined) return undefined;
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new ClientProfilesRefused(`${file} cannot be read`);
  }
  try {
    return parseClientProfiles(text);
  } catch (e) {
    if (e instanceof ClientProfilesInvalid)
      throw new ClientProfilesRefused(`${file}: ${e.message}`);
    throw e;
  }
}
