// The apps the deployment knows (`SAVESLOT_KNOWN_APPS`; 05-surfaces §15 «认得出的应用»): a name and an
// icon for each, the hosts that are that app, and optionally the company that runs it and the
// deployment's notice to the person authorizing it. The authorization page shows them in place of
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
  /** The legal name of the company that runs the app, shown with its name. */
  readonly operator?: string;
  /** The deployment's notice by language, shown under the name: plain text, at most one link. */
  readonly notice?: Readonly<Partial<Record<NoticeLang, KnownAppNotice>>>;
}

/** The languages of the authorization page a notice can be written in. */
export const NOTICE_LANGS = ["en", "zh-CN"] as const;
export type NoticeLang = (typeof NOTICE_LANGS)[number];

/** A notice's text, and its one `https` link where the text has one (`at` is where it starts). */
export interface KnownAppNotice {
  readonly text: string;
  readonly link?: { readonly at: number; readonly url: string };
}

/** The list by host: each host is one app's. */
export type KnownApps = ReadonlyMap<string, KnownApp>;

const NAME_MAX = 60;
const OPERATOR_MAX = 120;
const NOTICE_MAX = 1000;
/** A URL in a notice: from its scheme to the next space, less the punctuation that ends a sentence. */
const URL_IN_TEXT = /[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const SENTENCE_END = /[.,;:!?)\]。，；：！？）」』]+$/u;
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
    const { name, icon, hosts, operator, notice } = entry as Record<string, unknown>;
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
    const app: KnownApp = {
      name: name.trim(),
      icon,
      ...(operator === undefined ? {} : { operator: checkOperator(`${at} (${name})`, operator) }),
      ...(notice === undefined ? {} : { notice: checkNotice(`${at} (${name})`, notice) }),
    };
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
      apps.set(host, app);
    }
  });
  return apps;
}

function checkOperator(at: string, operator: unknown): string {
  if (
    typeof operator !== "string" ||
    operator.trim() === "" ||
    operator.length > OPERATOR_MAX ||
    /\p{Cc}/u.test(operator)
  ) {
    throw new KnownAppsInvalid(`${at}: operator must be 1 to ${OPERATOR_MAX} characters`);
  }
  return operator.trim();
}

function checkNotice(at: string, notice: unknown): Partial<Record<NoticeLang, KnownAppNotice>> {
  if (typeof notice !== "object" || notice === null || Array.isArray(notice)) {
    throw new KnownAppsInvalid(`${at}: notice must be an object of texts by language`);
  }
  const out: Partial<Record<NoticeLang, KnownAppNotice>> = {};
  const langs = Object.keys(notice);
  if (langs.length === 0) throw new KnownAppsInvalid(`${at}: notice has no language`);
  for (const lang of langs) {
    if (!(NOTICE_LANGS as readonly string[]).includes(lang)) {
      throw new KnownAppsInvalid(
        `${at}: notice language "${lang}" is not one of ${NOTICE_LANGS.join(", ")}`,
      );
    }
    const text = (notice as Record<string, unknown>)[lang];
    if (
      typeof text !== "string" ||
      text.trim() === "" ||
      text.length > NOTICE_MAX ||
      /\p{Cc}/u.test(text)
    ) {
      throw new KnownAppsInvalid(
        `${at}: notice ${lang} must be 1 to ${NOTICE_MAX} characters on one line`,
      );
    }
    const trimmed = text.trim();
    const urls = [...trimmed.matchAll(URL_IN_TEXT)];
    if (urls.length > 1) throw new KnownAppsInvalid(`${at}: notice ${lang} has more than one link`);
    const m = urls[0];
    if (m === undefined) {
      out[lang as NoticeLang] = { text: trimmed };
      continue;
    }
    const url = m[0].replace(SENTENCE_END, "");
    let ok = false;
    try {
      const u = new URL(url);
      ok = u.protocol === "https:" && u.username === "" && u.password === "";
    } catch {
      ok = false;
    }
    if (!ok) throw new KnownAppsInvalid(`${at}: notice ${lang} link must be an https URL`);
    out[lang as NoticeLang] = { text: trimmed, link: { at: m.index, url } };
  }
  return out;
}

/** The notice in the page's language, else in English, else in the one language it has. */
export function noticeFor(app: KnownApp, lang: "en" | "zh"): KnownAppNotice | undefined {
  const n = app.notice;
  if (n === undefined) return undefined;
  return (lang === "zh" ? n["zh-CN"] : n.en) ?? n.en ?? n["zh-CN"];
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
