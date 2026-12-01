// The apps the deployment knows (`SAVESLOT_KNOWN_APPS`; 05-surfaces §15 «认得出的应用»): a name and an
// icon for each, and the hosts that are that app. The authorization page shows them in place of
// what a client says about itself, only where a host the page can vouch for is on the list: a CIMD
// client's ID, or a dynamically registered client's `https` redirect URI, where the code goes. A
// loopback or app-scheme redirect, a name or an icon a client sends: never.

import type { OAuthClient } from "@fluxvita/saveslot-service";

/** One app on the list. */
export interface KnownApp {
  /** Shown as the app's name and prefilled as the connection's. */
  readonly name: string;
  /** A `data:image/…;base64,` URL, shown beside the name. */
  readonly icon: string;
}

/** The list by host: each host is one app's. */
export type KnownApps = ReadonlyMap<string, KnownApp>;

const NAME_MAX = 60;
const ICON_MAX = 64 * 1024;
const ICON = /^data:image\/(?:png|webp|jpeg|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The list cannot be used; the message names the entry and what is wrong. */
export class KnownAppsInvalid extends Error {
  override readonly name = "KnownAppsInvalid";
}

/**
 * The list from its JSON: an array of `{ "name", "icon", "hosts": [...] }`. Every problem refuses
 * the whole list, so a deployment never runs with part of it.
 */
export function parseKnownApps(text: string): KnownApps {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new KnownAppsInvalid("not JSON");
  }
  if (!Array.isArray(doc)) throw new KnownAppsInvalid("not an array of apps");
  const apps = new Map<string, KnownApp>();
  doc.forEach((entry: unknown, i) => {
    const at = `app ${i + 1}`;
    if (typeof entry !== "object" || entry === null)
      throw new KnownAppsInvalid(`${at}: not an object`);
    const { name, icon, hosts } = entry as Record<string, unknown>;
    if (
      typeof name !== "string" ||
      name.trim() === "" ||
      name.length > NAME_MAX ||
      /\p{Cc}/u.test(name)
    ) {
      throw new KnownAppsInvalid(`${at}: name must be 1 to ${NAME_MAX} characters`);
    }
    if (typeof icon !== "string" || icon.length > ICON_MAX || !ICON.test(icon)) {
      throw new KnownAppsInvalid(
        `${at} (${name}): icon must be a base64 data:image URL of PNG, WebP, JPEG or SVG, at most 64 KB`,
      );
    }
    if (!Array.isArray(hosts) || hosts.length === 0) {
      throw new KnownAppsInvalid(`${at} (${name}): hosts must list at least one host`);
    }
    for (const host of hosts) {
      if (typeof host !== "string" || !HOST.test(host)) {
        throw new KnownAppsInvalid(
          `${at} (${name}): "${String(host)}" is not a lowercase host name`,
        );
      }
      if (apps.has(host))
        throw new KnownAppsInvalid(`${at} (${name}): host ${host} is on the list twice`);
      apps.set(host, { name: name.trim(), icon });
    }
  });
  return apps;
}

/**
 * The listed app a request comes from, by the host the page can vouch for: a CIMD client's ID, or
 * a dynamically registered client's `https` redirect URI. Undefined for the CLI, for a loopback or
 * app-scheme redirect, and for a host not on the list.
 */
export function knownApp(
  apps: KnownApps | undefined,
  client: OAuthClient,
  redirectUri: string,
): KnownApp | undefined {
  if (apps === undefined || client.builtIn) return undefined;
  if (client.dynamic !== true) return client.host === undefined ? undefined : apps.get(client.host);
  const u = new URL(redirectUri);
  return u.protocol === "https:" ? apps.get(u.hostname) : undefined;
}
