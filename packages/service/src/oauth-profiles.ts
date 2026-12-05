// Client profiles (`SAVESLOT_CLIENT_PROFILES`; docs/zh-CN/spec/05-surfaces.md §15 «客户端配置»): the
// deployment names the OAuth clients that are served a profile other than the default, by what the
// authorization server can vouch for, the way the authorization page recognises an app (05 §15
// «认得出的应用»): a client document's ID by its host and path prefix (it is fetched over HTTPS from
// that host), or a dynamically registered client by its redirect URIs, every one of them `https` on
// a listed host (a code only ever goes to one of them). A grant takes its client's profile when its
// code is issued and keeps it (oauth-store.ts `oauth_grants.profile`): a change to the setting
// holds for grants made from then on.
//
// Which clients get a profile is the deployment's data, never the code's: no client is named here.

import type { OAuthClient } from "./oauth-client.ts";

/** The profiles a client can be given; a client none matches gets `default`. */
export const CLIENT_PROFILES = ["default", "fixed"] as const;
export type ClientProfile = (typeof CLIENT_PROFILES)[number];

/** What matches a profile: client document ID prefixes, and redirect hosts. */
export interface ProfileMatch {
  /** A client document's ID matches a prefix of the same origin whose path is its path, or, ending in `/`, starts it. */
  readonly clientIdPrefixes: readonly URL[];
  /** A dynamically registered client matches when every redirect URI is `https` on one of these. */
  readonly redirectHosts: ReadonlySet<string>;
}

/** The setting: the clients of each profile other than `default`. */
export type ClientProfiles = ReadonlyMap<Exclude<ClientProfile, "default">, ProfileMatch>;

/** The setting cannot be used; the message names the profile and the entry that is wrong. */
export class ClientProfilesInvalid extends Error {
  override readonly name = "ClientProfilesInvalid";
}

const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const KEYS = new Set(["client_id_prefixes", "redirect_hosts"]);

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** A client ID prefix as written: an `https` URL with a host and a path, nothing else. */
function prefixUrl(at: string, s: unknown): URL {
  const no = () =>
    new ClientProfilesInvalid(
      `${at}: "${String(s)}" is not an https URL with a lowercase host and a path, without a query or a fragment`,
    );
  if (typeof s !== "string") throw no();
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw no();
  }
  if (u.href !== s || u.protocol !== "https:" || !HOST.test(u.hostname) || u.port !== "")
    throw no();
  if (u.username !== "" || u.password !== "" || u.search !== "" || s.includes("#")) throw no();
  if (u.pathname === "/" || /(^|\/)\.\.?(\/|$)/.test(u.pathname)) throw no();
  return u;
}

/**
 * The setting from its JSON: an object whose keys are profile names other than `default`, each
 * `{ "client_id_prefixes": [...], "redirect_hosts": [...] }` with at least one entry in all. Every
 * problem refuses the whole setting, so a deployment never runs with part of it.
 */
export function parseClientProfiles(text: string): ClientProfiles {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ClientProfilesInvalid("not JSON");
  }
  if (!isObject(doc)) throw new ClientProfilesInvalid("not an object of profiles");
  const out = new Map<Exclude<ClientProfile, "default">, ProfileMatch>();
  for (const [profile, entry] of Object.entries(doc)) {
    if (profile === "default" || !(CLIENT_PROFILES as readonly string[]).includes(profile)) {
      const named = CLIENT_PROFILES.filter((p) => p !== "default").join(", ");
      throw new ClientProfilesInvalid(`"${profile}" is not a profile (profiles: ${named})`);
    }
    if (!isObject(entry)) throw new ClientProfilesInvalid(`${profile}: not an object`);
    const extra = Object.keys(entry).find((k) => !KEYS.has(k));
    if (extra !== undefined) throw new ClientProfilesInvalid(`${profile}: "${extra}" is not a key`);
    const list = (key: string): readonly unknown[] => {
      const v = entry[key] ?? [];
      if (!Array.isArray(v)) throw new ClientProfilesInvalid(`${profile}: ${key} is not a list`);
      return v;
    };
    const prefixes = list("client_id_prefixes").map((s, i) =>
      prefixUrl(`${profile}: client_id_prefixes ${i + 1}`, s),
    );
    if (new Set(prefixes.map((u) => u.href)).size !== prefixes.length)
      throw new ClientProfilesInvalid(`${profile}: a client ID prefix is listed twice`);
    const hosts = new Set<string>();
    for (const h of list("redirect_hosts")) {
      if (typeof h !== "string" || !HOST.test(h))
        throw new ClientProfilesInvalid(`${profile}: "${String(h)}" is not a lowercase host name`);
      if (hosts.has(h)) throw new ClientProfilesInvalid(`${profile}: host ${h} is listed twice`);
      hosts.add(h);
    }
    if (prefixes.length === 0 && hosts.size === 0)
      throw new ClientProfilesInvalid(`${profile}: matches no client`);
    out.set(profile as Exclude<ClientProfile, "default">, {
      clientIdPrefixes: prefixes,
      redirectHosts: hosts,
    });
  }
  return out;
}

/** Whether a client document's ID is under `prefix`: same origin, and its path or a path below it. */
function underPrefix(id: URL, prefix: URL): boolean {
  if (id.origin !== prefix.origin) return false;
  return (
    id.pathname === prefix.pathname ||
    (prefix.pathname.endsWith("/") && id.pathname.startsWith(prefix.pathname))
  );
}

/** Whether a client matches: by its document ID, or by every one of its redirect URIs. */
function matches(m: ProfileMatch, client: OAuthClient): boolean {
  if (client.builtIn) return false;
  if (client.dynamic === true) {
    return (
      client.redirectUris.length > 0 &&
      client.redirectUris.every((uri) => {
        try {
          const u = new URL(uri);
          return u.protocol === "https:" && m.redirectHosts.has(u.hostname);
        } catch {
          return false;
        }
      })
    );
  }
  let id: URL;
  try {
    id = new URL(client.id);
  } catch {
    return false;
  }
  return id.protocol === "https:" && m.clientIdPrefixes.some((p) => underPrefix(id, p));
}

/** The profile of a client under the setting: the first that matches, else `default`. */
export function profileOf(
  profiles: ClientProfiles | undefined,
  client: OAuthClient,
): ClientProfile {
  if (profiles !== undefined) {
    for (const [profile, m] of profiles) if (matches(m, client)) return profile;
  }
  return "default";
}

/** A profile as recorded (`oauth_grants.profile`): one this version does not know is `default`. */
export function recordedProfile(value: string | null | undefined): ClientProfile {
  return (CLIENT_PROFILES as readonly string[]).includes(value ?? "")
    ? (value as ClientProfile)
    : "default";
}
