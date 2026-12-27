// The tokens of the confirmation page for the user in person (05-surfaces «Confirmation page for
// the user in person»; 02-architecture `confirmations`), on a real control database, on either
// backend: one live token a connection an object at its current version, given back while live; a
// new one voiding the earlier ones; the token and the way back worked out from the row, never
// stored; one use, the click delay, expiry, the sweep; and the OAuth tables' step from format 4,
// which makes `confirmations`. Fictional IDs.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import {
  CONFIRM_CLICK_DELAY_MS,
  CONFIRM_SECONDS,
  type ConfirmationSubject,
  Confirmations,
  confirmationLive,
} from "./confirmations.ts";
import { upgradeTables } from "./control-tables.ts";
import type { DerivedKeys } from "./cursor.ts";
import {
  initOAuthTables,
  OAUTH_FORMAT,
  OAUTH_TABLES,
  type OAuthStore,
  openOAuthStore,
} from "./oauth-store.ts";
import { initControlPlane } from "./server-control-plane.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-confirmations-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const EXT = "https://saveslot.example";
const TENANT = `tn_${"6".repeat(26)}` as const;
const USER = `u_${"7".repeat(26)}` as const;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const NOW = "2026-11-21T08:00:00.000Z";
const later = (s: number) => new Date(Date.parse(NOW) + s * 1000).toISOString();

const key = (b: number) => Buffer.alloc(32, b);
const KEYS: DerivedKeys = {
  current: "k0000000000000001",
  byId: new Map([["k0000000000000001", key(1)]]),
};

const subject = (o: Partial<ConfirmationSubject> = {}): ConfirmationSubject => ({
  tenant: TENANT,
  account: USER,
  kind: "pending_item",
  object: `pi_${"A".repeat(16)}`,
  version: `iv_${"B".repeat(16)}.10.0`,
  issuer: A,
  ...o,
});
const tokenOf = (url: string) => url.slice(`${EXT}/confirm/`.length);

let n = 0;
let db: TenantStore;
let store: OAuthStore;
let c: Confirmations;

beforeEach(async () => {
  db = await testBackend().open({ kind: "pglite", dir: join(root, String(n++)) }, { create: true });
  await initControlPlane(db);
  await initOAuthTables(db);
  store = await openOAuthStore(db);
  await db.write((tx) =>
    tx.query(
      "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c1', 'd1', 'active')",
      [TENANT, USER],
    ),
  );
  c = new Confirmations({ store, keys: KEYS, external: `${EXT}/` });
}, T);
afterEach(async () => {
  await db.close();
}, T);

const rows = async () =>
  (
    await db.read((tx) =>
      tx.query<Record<string, unknown>>("SELECT * FROM confirmations ORDER BY issued_at, hash"),
    )
  ).rows;

describe("issuing", () => {
  it(
    "a 128-bit token in the page's address; the same while live; only its hash and inputs stored",
    async () => {
      const url = await c.issue(subject(), NOW);
      expect(url).toMatch(/^https:\/\/saveslot\.example\/confirm\/[A-Za-z0-9_-]{22}$/);
      const token = tokenOf(url);
      expect(Buffer.from(token, "base64url")).toHaveLength(16);
      // Shown again, by the same connection, at the same version: the same address, nothing new.
      expect(await c.issue(subject(), later(60))).toBe(url);
      const r = await rows();
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({
        hash: createHash("sha256").update(token).digest("hex"),
        account: USER,
        tenant: TENANT,
        kind: "pending_item",
        object: subject().object,
        version: subject().version,
        issuer: A,
        issued_at: NOW,
        shown_at: null,
        used_at: null,
        voided_at: null,
        expires_at: later(CONFIRM_SECONDS),
      });
      // The token itself is in no column.
      expect(JSON.stringify(r)).not.toContain(token);
      const e = await c.byToken(token);
      expect(e?.hash).toBe(r[0]?.["hash"]);
      expect(await c.byReturn(c.returnOf(e as never) as string)).toEqual(e);
    },
    T,
  );

  it(
    "a new version, an expired or a used one: a new token, and the connection's earlier ones void",
    async () => {
      const first = await c.issue(subject(), NOW);
      const second = await c.issue(subject({ version: `iv_${"C".repeat(16)}.11.0` }), later(1));
      expect(second).not.toBe(first);
      const e1 = await c.byToken(tokenOf(first));
      expect(e1?.voidedAt).toBe(later(1));
      expect(confirmationLive(e1 as never, later(1))).toBe(false);
      // Past its 10 minutes: a new one.
      const third = await c.issue(
        subject({ version: `iv_${"C".repeat(16)}.11.0` }),
        later(1 + CONFIRM_SECONDS),
      );
      expect(third).not.toBe(second);
      // Used: a new one.
      const e3 = await c.byToken(tokenOf(third));
      await c.show(e3 as never, later(2 + CONFIRM_SECONDS));
      expect(await c.use(e3 as never, later(4 + CONFIRM_SECONDS))).toBeDefined();
      const fourth = await c.issue(
        subject({ version: `iv_${"C".repeat(16)}.11.0` }),
        later(5 + CONFIRM_SECONDS),
      );
      expect(fourth).not.toBe(third);
    },
    T,
  );

  it(
    "another connection's token for the same item is its own; voiding one leaves the other",
    async () => {
      const a = await c.issue(subject(), NOW);
      const b = await c.issue(subject({ issuer: B }), NOW);
      expect(b).not.toBe(a);
      await c.issue(subject({ version: `iv_${"C".repeat(16)}.11.0` }), later(1));
      expect((await c.byToken(tokenOf(a)))?.voidedAt).toBeDefined();
      expect((await c.byToken(tokenOf(b)))?.voidedAt).toBeUndefined();
    },
    T,
  );

  it(
    "two showings at once give one token",
    async () => {
      const [x, y] = await Promise.all([c.issue(subject(), NOW), c.issue(subject(), NOW)]);
      expect(x).toBe(y);
      expect(await rows()).toHaveLength(1);
    },
    T,
  );

  it(
    "a key no longer in the key file: its token is gone, and showing again issues a new one",
    async () => {
      const first = await c.issue(subject(), NOW);
      const rotated = new Confirmations({
        store,
        keys: { current: "k0000000000000002", byId: new Map([["k0000000000000002", key(2)]]) },
        external: EXT,
      });
      expect(await rotated.byToken(tokenOf(first))).toBeUndefined();
      const second = await rotated.issue(subject(), later(1));
      expect(second).not.toBe(first);
      expect((await c.byToken(tokenOf(first)))?.voidedAt).toBe(later(1));
    },
    T,
  );

  it(
    "a token or a way back not of its shape, or not issued, finds nothing",
    async () => {
      await c.issue(subject(), NOW);
      for (const x of ["", "short", "A".repeat(22), "A".repeat(23), "../../x"]) {
        expect(await c.byToken(x)).toBeUndefined();
        expect(await c.byReturn(x)).toBeUndefined();
      }
    },
    T,
  );
});

describe("using", () => {
  it(
    "once, only after the page was shown a second before; never before it was shown",
    async () => {
      const token = tokenOf(await c.issue(subject(), NOW));
      const e = (await c.byToken(token)) as NonNullable<Awaited<ReturnType<typeof c.byToken>>>;
      // Never shown: not used.
      expect(await c.use(e, later(5))).toBeUndefined();
      expect(await c.show(e, later(5))).toBe(true);
      // Within the delay: not used, and still live.
      const soon = new Date(Date.parse(later(5)) + CONFIRM_CLICK_DELAY_MS - 1).toISOString();
      expect(await c.use(e, soon)).toBeUndefined();
      expect((await c.byToken(token))?.usedAt).toBeUndefined();
      const at = new Date(Date.parse(later(5)) + CONFIRM_CLICK_DELAY_MS).toISOString();
      expect(await c.use(e, at)).toMatchObject({ hash: e.hash, shownAt: later(5) });
      expect((await c.byToken(token))?.usedAt).toBe(at);
      // Once.
      expect(await c.use(e, later(10))).toBeUndefined();
      expect(await c.show(e, later(10))).toBe(false);
    },
    T,
  );

  it(
    "an expired or void one is not shown nor used",
    async () => {
      const token = tokenOf(await c.issue(subject(), NOW));
      const e = (await c.byToken(token)) as NonNullable<Awaited<ReturnType<typeof c.byToken>>>;
      expect(await c.show(e, later(CONFIRM_SECONDS))).toBe(false);
      await c.issue(subject({ version: `iv_${"C".repeat(16)}.11.0` }), later(1));
      expect(await c.show(e, later(2))).toBe(false);
      expect(await c.use(e, later(5))).toBeUndefined();
    },
    T,
  );

  it(
    "the sweep clears expired ones, used and void ones once they would have expired",
    async () => {
      const used = tokenOf(await c.issue(subject(), NOW));
      const e = (await c.byToken(used)) as NonNullable<Awaited<ReturnType<typeof c.byToken>>>;
      await c.show(e, later(1));
      await c.use(e, later(3));
      await c.issue(subject({ object: `pi_${"D".repeat(16)}` }), later(100));
      await store.sweep(later(CONFIRM_SECONDS + 1));
      expect((await rows()).map((r) => r["object"])).toEqual([`pi_${"D".repeat(16)}`]);
    },
    T,
  );
});

describe("the OAuth tables upgraded from format 4", () => {
  it(
    "makes confirmations, empty, and changes nothing else",
    async () => {
      // As format 4 left them: no confirmations, and none of format 6's: the login instant, a
      // code's slot range, the operations waiting for confirmation.
      await db.write((tx) =>
        tx.exec(`DROP TABLE confirmations;
          DROP TABLE pending_operations;
          DROP TABLE recent_login_issues;
          ALTER TABLE oauth_grants DROP COLUMN auth_time;
          ALTER TABLE oauth_codes DROP COLUMN slot_range;
          UPDATE control_meta SET value = '4' WHERE key = 'oauth_format';
          INSERT INTO web_forms (hash, bound_to, expires_at) VALUES ('f-1', 'l-1 q', '${later(60)}');`),
      );
      await expect(openOAuthStore(db)).rejects.toMatchObject({ code: "oauth_format_old" });
      const told: unknown[] = [];
      await upgradeTables(db, [OAUTH_TABLES], { now: later(120), onEvent: (e) => told.push(e) });
      expect(told).toContainEqual(
        expect.objectContaining({ event: "control_upgrade_step", tables: "oauth", step: "4->5" }),
      );
      const meta = await db.read((tx) =>
        tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'oauth_format'"),
      );
      expect(meta.rows).toEqual([{ value: String(OAUTH_FORMAT) }]);
      expect(await rows()).toEqual([]);
      const forms = await db.read((tx) => tx.query("SELECT hash FROM web_forms"));
      expect(forms.rows).toEqual([{ hash: "f-1" }]);
      // The store opens, and issues.
      store = await openOAuthStore(db);
      c = new Confirmations({ store, keys: KEYS, external: EXT });
      expect(await c.issue(subject(), later(130))).toMatch(/\/confirm\//);
    },
    T,
  );
});
