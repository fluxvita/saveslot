// Client profiles (`SAVESLOT_CLIENT_PROFILES`; docs/zh-CN/spec/05-surfaces.md §15 «客户端配置»): what an
// MCP connection is served is chosen by the OAuth client its grant was issued to. The deployment
// lists, per profile, what matches it: a client ID document URL (CIMD) by its host and path prefix,
// or, for a dynamically registered client, every `https` redirect URI on the listed hosts. A grant
// takes the profile its client matches when it is issued, and keeps it; a client that matches none
// gets the default profile. The hosts are deployment data: no platform is named in code.
//
// Both rules rest on what the authorization server can vouch for: a CIMD client ID is fetched over
// `https` from its own host, and a code is only ever delivered to the client's redirect URIs, so a
// client that claims a listed host cannot receive a code it could redeem.

import { CLI_CLIENT_ID, CONSOLE_CLIENT_ID } from "./oauth-client.ts";
import { DCR_PREFIX, registeredRedirectUris } from "./oauth-registration.ts";

/**
 * The profiles the MCP surface serves besides the default one. `fixed`: what a platform that
 * snapshots a server at registration and reviews it needs (05-surfaces §15 «客户端配置»).
 */
export const CLIENT_PROFILES = ["fixed"] as const;
export type ClientProfile = (typeof CLIENT_PROFILES)[number];

/** One client ID document URL prefix: its host, and the path its URLs start with. */
interface DocumentPrefix {
  readonly host: string;
  readonly path: string;
}

interface ProfileRule {
  readonly profile: ClientProfile;
  readonly documents: readonly DocumentPrefix[];
  readonly redirectHosts: ReadonlySet<string>;
}

/** The deployment's client profiles, as read from their JSON. */
export interface ClientProfiles {
  readonly rules: readonly ProfileRule[];
}

/** The setting cannot be used; the message names the entry and what is wrong. */
export class ClientProfilesInvalid extends Error {
  override readonly name = "ClientProfilesInvalid";
}

const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * The profiles from their JSON: an array of
 * `{ "profile", "client_id_prefixes": [...], "redirect_hosts": [...] }`, at least one of the two
 * lists not empty. A prefix is an `https` URL with a path and no query or fragment; a host is a
 * lowercase host name without a port. A host or prefix may belong to one entry only. Every problem
 * refuses the whole setting, so a deployment never runs with part of it.
 */
export function parseClientProfiles(text: string): ClientProfiles {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ClientProfilesInvalid("not JSON");
  }
  if (!Array.isArray(doc)) throw new ClientProfilesInvalid("not an array of profiles");
  const hosts = new Set<string>();
  const prefixes = new Set<string>();
  const rules = doc.map((entry: unknown, i): ProfileRule => {
    const at = `entry ${i + 1}`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry))
      throw new ClientProfilesInvalid(`${at}: not an object`);
    const e = entry as Record<string, unknown>;
    const extra = Object.keys(e).find(
      (k) => k !== "profile" && k !== "client_id_prefixes" && k !== "redirect_hosts",
    );
    if (extra !== undefined) throw new ClientProfilesInvalid(`${at}: unknown key ${extra}`);
    const profile = e["profile"];
    if (!CLIENT_PROFILES.includes(profile as ClientProfile)) {
      throw new ClientProfilesInvalid(
        `${at}: profile must be one of ${CLIENT_PROFILES.join(", ")}`,
      );
    }
    const list = (key: string): readonly unknown[] => {
      const v = e[key] ?? [];
      if (!Array.isArray(v)) throw new ClientProfilesInvalid(`${at}: ${key} must be an array`);
      return v;
    };
    const documents = list("client_id_prefixes").map((p): DocumentPrefix => {
      const u = typeof p === "string" ? prefixUrl(p) : undefined;
      if (u === undefined) {
        throw new ClientProfilesInvalid(
          `${at}: "${String(p)}" is not an https URL with a path and no query or fragment`,
        );
      }
      if (prefixes.has(u.href)) throw new ClientProfilesInvalid(`${at}: ${u.href} is listed twice`);
      prefixes.add(u.href);
      return { host: u.hostname, path: u.pathname };
    });
    const redirectHosts = new Set<string>();
    for (const h of list("redirect_hosts")) {
      if (typeof h !== "string" || !HOST.test(h)) {
        throw new ClientProfilesInvalid(`${at}: "${String(h)}" is not a lowercase host name`);
      }
      if (hosts.has(h)) throw new ClientProfilesInvalid(`${at}: host ${h} is listed twice`);
      hosts.add(h);
      redirectHosts.add(h);
    }
    if (documents.length === 0 && redirectHosts.size === 0) {
      throw new ClientProfilesInvalid(
        `${at}: client_id_prefixes or redirect_hosts must list at least one`,
      );
    }
    return { profile: profile as ClientProfile, documents, redirectHosts };
  });
  return { rules };
}

function prefixUrl(text: string): URL | undefined {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return undefined;
  }
  if (u.href !== text || u.protocol !== "https:" || u.port !== "") return undefined;
  if (u.search !== "" || u.hash !== "" || text.includes("#") || text.includes("?"))
    return undefined;
  if (u.username !== "" || u.password !== "" || !HOST.test(u.hostname)) return undefined;
  if (u.pathname === "/" || u.pathname === "") return undefined;
  return u;
}

/**
 * The profile a client ID matches, if any: a CIMD client ID by its host and path prefix; a
 * dynamically registered client when every redirect URI it registered is `https` on one entry's
 * hosts. Saveslot's own clients match none. The client ID is one the authorization server already
 * took (a code was issued to it): this reads it, and checks nothing of it.
 */
export function profileOfClient(
  profiles: ClientProfiles | undefined,
  clientId: string,
): ClientProfile | undefined {
  if (profiles === undefined || clientId === CLI_CLIENT_ID || clientId === CONSOLE_CLIENT_ID)
    return undefined;
  if (clientId.startsWith(DCR_PREFIX)) {
    const uris = registeredRedirectUris(clientId);
    if (uris === undefined || uris.length === 0) return undefined;
    const hosts = uris.map((r) => {
      const u = new URL(r);
      return u.protocol === "https:" ? u.hostname : undefined;
    });
    return profiles.rules.find((rule) =>
      hosts.every((h) => h !== undefined && rule.redirectHosts.has(h)),
    )?.profile;
  }
  let u: URL;
  try {
    u = new URL(clientId);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:") return undefined;
  return profiles.rules.find((rule) =>
    rule.documents.some((d) => d.host === u.hostname && u.pathname.startsWith(d.path)),
  )?.profile;
}
