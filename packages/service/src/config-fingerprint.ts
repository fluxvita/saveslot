// The server mode's configuration fingerprint (06-cli §4.1 «Settings every process shares»): the settings
// every process of a deployment must share, each hashed, recorded as `control_meta`'s
// `config_fingerprint`. A process starting compares its own with the one recorded: one holding the
// server lock alone writes or rewrites it (the deployment was stopped for the change), any other is
// refused when they differ, told which settings. Only hashes are recorded: no setting's value is
// kept in the control database, and a refusal names settings, never values.
//
// The cell's item says how the cell was told apart besides its hash (`system_identifier:` or
// `url:`): two processes telling it apart differently differ in that item, as two processes
// pointed at two clusters do, and the refusal says the ways differ.

import { createHash } from "node:crypto";
import type { ReadTx } from "@fluxvita/saveslot-kernel";
import { DEFAULT_APP_ROLE } from "./app-storage.ts";
import { RECENT_LOGIN_SECONDS } from "./recent-login.ts";
import type { ControlDb } from "./server-control-plane.ts";
import { DEFAULT_SQL_ROLE } from "./sql-role.ts";

/** The settings, in the order a refusal names them. */
export const FINGERPRINT_ITEMS = [
  "trusted_proxies",
  "public_url",
  "allowed_origins",
  "identity",
  "handle_keys",
  "deletion_grace",
  "cell",
  "app_role",
  "sql_role",
  "web",
  "api_aliases",
  "artifact_url",
  "viewer_url",
  "trust_verified_email",
  "verify_email_url",
  "web_help_url",
  "web_home_url",
  "host_return_url",
  "recent_login_seconds",
] as const;

export type FingerprintItem = (typeof FINGERPRINT_ITEMS)[number];

/** How the cell was told apart: its cluster's system identifier, or its address when not readable. */
export type CellIdentity =
  | { readonly by: "system_identifier"; readonly value: string }
  | { readonly by: "url"; readonly value: string };

/** What a process's settings come to, in the forms hashed (each list's order and repeats ignored). */
export interface FingerprintInput {
  readonly trustedProxies: readonly string[];
  readonly publicUrl: string;
  readonly allowedOrigins: readonly string[];
  /** Absent: the local accounts. */
  readonly identity?: {
    readonly issuer: string;
    readonly loginUrl: string;
    readonly kids: readonly string[];
  };
  /** The handle key file's key IDs (never the keys). */
  readonly handleKeyIds: readonly string[];
  /** `SAVESLOT_TENANT_DELETION_GRACE`, in seconds. */
  readonly deletionGraceS: number;
  readonly cell: CellIdentity;
  /** `SAVESLOT_APP_ROLE` (02-architecture §8 «Application-layer storage»). */
  readonly appRole: string;
  /** `SAVESLOT_SQL_ROLE` (02-architecture §7 «Restricted SQL on PostgreSQL»). */
  readonly sqlRole: string;
  /** `SAVESLOT_WEB` and `SAVESLOT_WEB_ORIGIN`: the viewer origin when it is on; absent: off. */
  readonly webOrigin?: string;
  /** `SAVESLOT_API_ALIASES`, the hosts that serve only the token API; absent: none. */
  readonly apiAliases?: readonly string[];
  /** `SAVESLOT_ARTIFACT_URL`; absent: not set. */
  readonly artifactUrl?: string;
  /** `SAVESLOT_VIEWER_URL`; absent: not set. */
  readonly viewerUrl?: string;
  /** `SAVESLOT_TRUST_VERIFIED_EMAIL`; absent: off. */
  readonly trustVerifiedEmail?: boolean;
  /** `SAVESLOT_VERIFY_EMAIL_URL`; absent: not set. */
  readonly verifyEmailUrl?: string;
  /** `SAVESLOT_WEB_HELP_URL`; absent: not set. */
  readonly webHelpUrl?: string;
  readonly webHomeUrl?: string;
  /** `SAVESLOT_HOST_RETURN_URL`; absent: not set. */
  readonly hostReturnUrl?: string;
  /** `SAVESLOT_RECENT_LOGIN_SECONDS`. */
  readonly recentLoginSeconds: number;
}

export interface ConfigFingerprint {
  readonly v: 1;
  readonly items: Readonly<Record<FingerprintItem, string>>;
}

const sha256 = (v: unknown): string =>
  createHash("sha256").update(JSON.stringify(v), "utf8").digest("hex");

const set = (xs: readonly string[]): string[] => [...new Set(xs)].sort();

/** The fingerprint of a process's settings. */
export function fingerprintOf(c: FingerprintInput): ConfigFingerprint {
  return {
    v: 1,
    items: {
      trusted_proxies: sha256(set(c.trustedProxies)),
      public_url: sha256(c.publicUrl),
      allowed_origins: sha256(set(c.allowedOrigins)),
      identity: sha256(
        c.identity === undefined
          ? "local"
          : ["external", c.identity.issuer, c.identity.loginUrl, set(c.identity.kids)],
      ),
      handle_keys: sha256(set(c.handleKeyIds)),
      deletion_grace: sha256(c.deletionGraceS),
      cell: cellItem(c.cell),
      app_role: sha256(c.appRole),
      sql_role: sha256(c.sqlRole),
      web: sha256(c.webOrigin === undefined ? "off" : ["on", c.webOrigin]),
      api_aliases: sha256(set(c.apiAliases ?? [])),
      artifact_url: sha256(c.artifactUrl ?? null),
      viewer_url: sha256(c.viewerUrl ?? null),
      trust_verified_email: sha256(c.trustVerifiedEmail ?? false),
      verify_email_url: sha256(c.verifyEmailUrl ?? null),
      web_help_url: sha256(c.webHelpUrl ?? null),
      web_home_url: sha256(c.webHomeUrl ?? null),
      host_return_url: sha256(c.hostReturnUrl ?? null),
      recent_login_seconds: sha256(c.recentLoginSeconds),
    },
  };
}

/** The cell's item: how it was told apart, and the hash of what told it apart. */
export const cellItem = (c: CellIdentity): string => `${c.by}:${sha256(c.value)}`;

/**
 * The cell's item of the deployment's recorded fingerprint; undefined when none is recorded or it
 * is not of its form. A whole tenant's deletion takes a database refused as not existing for not
 * there only on the server this names (02-architecture §9 «Deleting a whole tenant (server mode)»).
 */
export async function recordedCellItem(db: ControlDb, tx?: ReadTx): Promise<string | undefined> {
  const ask = (t: ReadTx) =>
    t.query<{ value: string }>("SELECT value FROM control_meta WHERE key = $1", [KEY]);
  const r = await (tx === undefined ? db.read(ask) : ask(tx));
  const text = r.rows[0]?.value;
  return text === undefined ? undefined : parseFingerprint(text)?.items.cell;
}

const ITEM = /^[0-9a-f]{64}$/;
const CELL_ITEM = /^(system_identifier|url):[0-9a-f]{64}$/;

/** A recorded fingerprint read back; undefined when it is not of this form. */
export function parseFingerprint(text: string): ConfigFingerprint | undefined {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).sort().join(",") !== "items,v" || o["v"] !== 1) return undefined;
  const items = o["items"];
  if (items === null || typeof items !== "object" || Array.isArray(items)) return undefined;
  let it = items as Record<string, unknown>;
  // A record made before the application-layer role was a setting: that version's processes all
  // used no role, which is the default role's setting as far as sharing one goes.
  if (!("app_role" in it)) it = { ...it, app_role: sha256(DEFAULT_APP_ROLE) };
  // A record made before restricted SQL had a role: that version used none, and the default stands.
  if (!("sql_role" in it)) it = { ...it, sql_role: sha256(DEFAULT_SQL_ROLE) };
  // A record made before the web viewer's settings: that version's processes all had the viewer
  // off, and neither address set.
  if (!("web" in it)) it = { ...it, web: sha256("off") };
  if (!("api_aliases" in it)) it = { ...it, api_aliases: sha256(set([])) };
  if (!("artifact_url" in it)) it = { ...it, artifact_url: sha256(null) };
  if (!("viewer_url" in it)) it = { ...it, viewer_url: sha256(null) };
  if (!("trust_verified_email" in it)) it = { ...it, trust_verified_email: sha256(false) };
  if (!("verify_email_url" in it)) it = { ...it, verify_email_url: sha256(null) };
  if (!("web_help_url" in it)) it = { ...it, web_help_url: sha256(null) };
  if (!("web_home_url" in it)) it = { ...it, web_home_url: sha256(null) };
  if (!("host_return_url" in it)) it = { ...it, host_return_url: sha256(null) };
  // Before the setting there was nothing it governs: read as the default, not as a change.
  if (!("recent_login_seconds" in it))
    it = { ...it, recent_login_seconds: sha256(RECENT_LOGIN_SECONDS) };
  if (Object.keys(it).sort().join(",") !== [...FINGERPRINT_ITEMS].sort().join(",")) {
    return undefined;
  }
  for (const k of FINGERPRINT_ITEMS) {
    const x = it[k];
    if (typeof x !== "string" || !(k === "cell" ? CELL_ITEM : ITEM).test(x)) return undefined;
  }
  return { v: 1, items: it as Record<FingerprintItem, string> };
}

/** A difference: the setting, and for the cell whether the ways it was told apart differ. */
export interface FingerprintDifference {
  readonly item: FingerprintItem;
  /** The cell only: told apart one way here and the other in the record. */
  readonly ways?: { readonly recorded: string; readonly here: string };
}

/** The settings that differ, in `FINGERPRINT_ITEMS`' order. */
export function differences(
  recorded: ConfigFingerprint,
  here: ConfigFingerprint,
): FingerprintDifference[] {
  const out: FingerprintDifference[] = [];
  for (const item of FINGERPRINT_ITEMS) {
    const a = recorded.items[item];
    const b = here.items[item];
    if (a === b) continue;
    if (item === "cell") {
      const wa = a.slice(0, a.indexOf(":"));
      const wb = b.slice(0, b.indexOf(":"));
      out.push(wa === wb ? { item } : { item, ways: { recorded: wa, here: wb } });
    } else out.push({ item });
  }
  return out;
}

/** A process whose settings differ from the recorded ones, not holding the server lock alone. */
export class ConfigFingerprintMismatch extends Error {
  override readonly name = "ConfigFingerprintMismatch";
  readonly code = "config_fingerprint_mismatch";
  readonly differences: readonly FingerprintDifference[];
  constructor(differences: readonly FingerprintDifference[]) {
    super(
      `this process's settings differ from the deployment's: ${differences.map((d) => d.item).join(", ")}`,
    );
    this.differences = differences;
  }
}

/**
 * None recorded, and the process does not hold the server lock alone: a process that had it shared
 * finds another running, which records the settings at its start, so none recorded is not guessed
 * at. Every process stopped, a start records them.
 */
export class ConfigFingerprintNotRecorded extends Error {
  override readonly name = "ConfigFingerprintNotRecorded";
  readonly code = "config_fingerprint_not_recorded";
  constructor() {
    super("the deployment's settings are not recorded, and other processes run");
  }
}

/** What the check did. */
export type FingerprintCheck =
  | { readonly kind: "written" }
  | { readonly kind: "same" }
  | { readonly kind: "rewritten"; readonly differences: readonly FingerprintDifference[] };

const KEY = "config_fingerprint";

/**
 * Compares the process's fingerprint with the recorded one. The same: nothing. None recorded:
 * written when `exclusive` (the caller holds the server lock alone: no other process runs), else
 * refused with `ConfigFingerprintNotRecorded`. Different (or a record not of its form, every
 * setting then differing): rewritten when `exclusive`, else refused with
 * `ConfigFingerprintMismatch`. Refused, nothing is written.
 */
export async function checkConfigFingerprint(
  db: ControlDb,
  here: ConfigFingerprint,
  o: { readonly exclusive: boolean },
): Promise<FingerprintCheck> {
  return await db.write(async (tx) => {
    const r = await tx.query<{ value: string }>(
      "SELECT value FROM control_meta WHERE key = $1 FOR UPDATE",
      [KEY],
    );
    const text = r.rows[0]?.value;
    const value = JSON.stringify(here);
    if (text === undefined) {
      if (!o.exclusive) throw new ConfigFingerprintNotRecorded();
      await tx.query("INSERT INTO control_meta (key, value) VALUES ($1, $2)", [KEY, value]);
      return { kind: "written" };
    }
    const recorded = parseFingerprint(text);
    const diff =
      recorded === undefined
        ? FINGERPRINT_ITEMS.map((item) => ({ item }))
        : differences(recorded, here);
    if (diff.length === 0) return { kind: "same" };
    if (!o.exclusive) throw new ConfigFingerprintMismatch(diff);
    await tx.query("UPDATE control_meta SET value = $2 WHERE key = $1", [KEY, value]);
    return { kind: "rewritten", differences: diff };
  });
}
