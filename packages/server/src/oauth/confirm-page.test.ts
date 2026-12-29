// The confirmation page for the user in person (05-surfaces «Confirmation page for the user in
// person») over real HTTP on the loopback, on a real control database and tenant (on either
// backend). An item only the user may confirm (a connection's undo of another writer's write under
// `undo_revoke_others: user_confirms`): its detail and its write receipt give the page's address;
// the page sends a browser with no login to the login, back by a handle only; shows the item to its
// account's user and nothing to another; takes a choice once, after the click delay, under the
// login page's `Origin` check and a one-time form token; Decline does nothing. The framework with a
// stand-in kind: a version that no longer matches gives a new token and the page again; a kind
// that needs a fresh login is refused. The identity provider is the test's own, signing in by a
// cookie. Fictional IDs, names and values.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CONFIRM_KEY_PURPOSE,
  Confirmations,
  type ConfirmUrlOf,
  CursorKeys,
  DEFAULT_APP_ROLE,
  type IdentityProvider,
  type IdentityRequest,
  kernelCall,
  type Operation,
  outsideWebSet,
  PAGE_HEADERS,
  type Principal,
  runOperation,
  SCOPES,
  type ServedTenant,
  serverUserCaller,
  tokenHash,
  WEB_ISSUER,
} from "@fluxvita/saveslot-service";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type OAuthTestBed, oauthTestBed } from "../../../service/src/oauth.fixture.ts";
import {
  readsRecorded,
  registerActors,
  rowsSlot,
  userConfirms,
} from "../../../service/src/testing/confirm-item.fixture.ts";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { inPersonOf } from "../mcp/handler.ts";
import { renderError, renderStrict } from "../mcp/render.ts";
import type { ConfirmationKindHandler } from "./confirm-kinds.ts";
import { handleOAuth } from "./routes.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-confirm-page-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const EXT = "https://saveslot.example";
const TENANT = `tn_${"5".repeat(26)}` as const;
const USER = `u_${"4".repeat(26)}` as const;
const OTHER = `u_${"9".repeat(26)}` as const;
const A = `ci_${"2".repeat(26)}` as const;
const B = `ci_${"3".repeat(26)}` as const;
const NOW = "2026-11-21T08:00:00.000Z";
const windows = { requestKey: 600_000, idempotencyKey: 86_400_000 };

/** Sign-ins of the stand-in provider by the `sid` cookie: s-0 the tenant's owner, s-9 another. */
const signIn = (sid: string) =>
  sid === "s-0"
    ? { user: USER, session: "session-0", name: "Alex <Example>", expiresAt: later(3600) }
    : sid === "s-9"
      ? { user: OTHER, session: "session-9", name: "Sam", expiresAt: later(3600) }
      : undefined;
let loginsBegun: string[] = [];
const identity: IdentityProvider = {
  currentUser: async (req: IdentityRequest) => signIn(req.cookies.get("sid") ?? ""),
  beginLogin: async (_req, returnTo) => {
    loginsBegun.push(returnTo);
    return {
      kind: "redirect",
      location: `/account/login?return_to=${encodeURIComponent(returnTo)}`,
    };
  },
  userState: async () => "active",
  endLogin: async () => [],
  paths: new Set<string>(),
  handle: async () => undefined,
  // The web viewer's sign-in ends and lookups: not the confirmation page's.
  endLoginById: async () => {},
  inLogin: async () => {
    throw new Error("not used here");
  },
  issueUserSession: async () => {
    throw new Error("the page issues no session");
  },
};

let bed: OAuthTestBed;
let server: Server;
let base: string;
let confirmations: Confirmations;
let cursors: CursorKeys;
let clock = NOW;
let logged: Readonly<Record<string, string | number>>[] = [];
let kinds: ReadonlyMap<string, ConfirmationKindHandler> | undefined;
function later(s: number, from = NOW): string {
  return new Date(Date.parse(from) + s * 1000).toISOString();
}
const tick = (ms: number) => {
  clock = new Date(Date.parse(clock) + ms).toISOString();
};

/** A connection's principal, seeing every slot. */
const conn = (actor: `ci_${string}`): Principal => ({
  kind: "connection",
  actor,
  scopes: SCOPES,
  visibility: { kind: "all" },
});
const served = (): ServedTenant => ({
  tenant: TENANT,
  store: bed.tenant,
  anchor: bed.cp.anchors,
  connections: {
    issue: async () => {
      throw new Error("not here");
    },
    revoke: async () => {
      throw new Error("not here");
    },
  },
});
/** Runs `operation` as `principal`, with the confirmation page's address as the server gives it. */
async function run(
  principal: Principal,
  operation: Operation,
  body: object,
  o: {
    /** `local`: no issuer, as in local mode; `failing`: an issuer that fails. */
    readonly issuer?: "local" | "failing";
    readonly warn?: (event: string, fields: Readonly<Record<string, string>>) => void;
    /** As `/web` runs it: the web viewer's session (13-web-viewer/02-sessions §3). */
    readonly web?: true;
    readonly idempotencyKey?: string;
  } = {},
  // biome-ignore lint/suspicious/noExplicitAny: results read as JSON
): Promise<any> {
  const tenant = served();
  const failing: ConfirmUrlOf = async () => {
    throw new Error("the control database is gone");
  };
  return runOperation({
    tenant,
    cursors,
    operation,
    call: kernelCall({
      principal,
      tenant,
      operation,
      body,
      now: clock,
      windows,
      cursors,
      ...(o.idempotencyKey !== undefined ? { idempotencyKey: o.idempotencyKey } : {}),
    }),
    warn: o.warn ?? (() => {}),
    ...(o.issuer === "local"
      ? {}
      : o.issuer === "failing"
        ? { confirmUrl: failing }
        : { confirmUrl: issuer }),
    ...(o.web === true ? { web: true as const } : {}),
  });
}

/** The server's issuer of confirmation pages, bound to the tenant's owner. */
const issuer: ConfirmUrlOf = (c) =>
  confirmations.issue(
    {
      tenant: c.tenant,
      account: USER,
      kind: "pending_item",
      object: c.item,
      version: c.itemVer,
      issuer: c.issuer,
    },
    c.now,
  );

beforeAll(async () => {
  bed = await oauthTestBed({
    backend: testBackend(),
    dir: root,
    tenant: TENANT,
    user: USER,
    now: NOW,
    external: EXT,
    fetchClient: async () => {
      throw new Error("no client document is fetched here");
    },
  });
  await registerActors(bed.tenant, [A, B]);
  const keyFile = join(root, "handle-key");
  await CursorKeys.createFile(keyFile);
  cursors = await CursorKeys.fromFile(keyFile);
  confirmations = new Confirmations({
    store: bed.oauth,
    keys: cursors.derive(CONFIRM_KEY_PURPOSE),
    external: EXT,
  });
  await rowsSlot(bed.tenant, USER, later(1));
  server = createServer((req, res) => {
    handleOAuth(req, res, {
      deps: bed.deps,
      identity,
      remote: () => "192.0.2.7",
      now: () => clock,
      log: (f) => logged.push(f),
      warn: () => {},
      confirmations,
      userCaller: (tenant, user) =>
        serverUserCaller({
          control: bed.cp,
          appRole: DEFAULT_APP_ROLE,
          pool: bed.deps.pool,
          tenant,
          user,
        }),
      cursors,
      windows,
      ...(kinds !== undefined ? { kinds } : {}),
    }).then((handled) => {
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, T);
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await bed?.close();
}, T);

beforeEach(() => {
  loginsBegun = [];
  logged = [];
  kinds = undefined;
});

let minute = 0;

/**
 * An item only the user may confirm: A inserts a row, B changes it, A undoes B's write. The undo's
 * receipt, as A was given it.
 */
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
async function anItem(o: Parameters<typeof run>[3] = {}): Promise<any> {
  clock = later(60 * ++minute);
  const a = await run(conn(A), "write", {
    sv: 1,
    ops: [{ intent: "insert", table: "rows", set: { b: `r${minute}`, c: "x" } }],
  });
  const row = a.ops[0].target.row;
  const b = await run(conn(B), "write", {
    sv: 1,
    ops: [{ intent: "update", table: "rows", row, ver: a.ops[0].ver, set: { c: "y" } }],
  });
  await userConfirms(bed.tenant, TENANT, USER, clock);
  return run(
    conn(A),
    "write",
    { sv: 1, ops: [{ table: "rows", row, revert: { undo: b.seq } }] },
    o,
  );
}

const tokenOf = (url: string) => url.slice(`${EXT}/confirm/`.length);
const get = (path: string, sid?: string) =>
  fetch(`${base}${path}`, {
    headers: sid === undefined ? {} : { cookie: `sid=${sid}` },
    redirect: "manual",
  });
const post = (path: string, sid: string, fields: Record<string, string>, more = {}) =>
  fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      cookie: `sid=${sid}`,
      ...more,
    },
    body: new URLSearchParams(fields).toString(),
    redirect: "manual",
  });
async function formOf(
  r: Response,
): Promise<{ html: string; form: string; action: string; offered?: string }> {
  const html = await r.text();
  const form = /name="form_token" value="([^"]+)"/.exec(html)?.[1];
  const action = /<form method="post" action="([^"]+)"/.exec(html)?.[1];
  if (form === undefined || action === undefined) throw new Error(`no form on the page: ${html}`);
  const offered = /name="offered" value="([^"]*)"/.exec(html)?.[1];
  return { html, form, action, ...(offered !== undefined ? { offered } : {}) };
}
/** A page's form as a browser posts it, with `choice` pressed. */
const answer = (page: { form: string; offered?: string }, choice: string) => ({
  form_token: page.form,
  ...(page.offered !== undefined ? { offered: page.offered } : {}),
  choice,
});
const row = async (token: string) =>
  (
    await bed.control.read((tx) =>
      tx.query<{ used_at: string | null; shown_at: string | null }>(
        "SELECT used_at, shown_at FROM confirmations WHERE hash = $1",
        [tokenHash(token)],
      ),
    )
  ).rows[0];

describe("the address, in the item's detail and the write receipt", () => {
  it(
    "the receipt and the detail give the same address while it is live; another connection its own",
    async () => {
      const u = await anItem();
      const ref = u.pending[0];
      expect(ref.reason).toBe("other_writer");
      expect(ref.confirm_url).toMatch(/^https:\/\/saveslot\.example\/confirm\/[A-Za-z0-9_-]{22}$/);
      const d = await run(conn(A), "pending", { id: ref.id });
      expect(d.user_session_only).toEqual(["confirm"]);
      expect(d.confirm_url).toBe(ref.confirm_url);
      // The key comes right after user_session_only.
      const keys = Object.keys(d);
      expect(keys[keys.indexOf("user_session_only") + 1]).toBe("confirm_url");
      expect((await run(conn(A), "pending", { id: ref.id })).confirm_url).toBe(ref.confirm_url);
      const other = await run(conn(B), "pending", { id: ref.id });
      expect(other.confirm_url).toMatch(/\/confirm\//);
      expect(other.confirm_url).not.toBe(ref.confirm_url);
    },
    T,
  );

  it(
    "the MCP text of the undo's receipt and of the detail: the user confirms it themselves, why, and what this connection can still do",
    async () => {
      const u = await anItem();
      const id = u.pending[0].id as string;
      const url = u.pending[0].confirm_url as string;
      const receipt = renderStrict("record_undo", u, new Date(clock));
      expect(receipt).toContain(`awaits confirmation in ${id}`);
      expect(receipt).toContain("it would remove values another writer wrote:");
      expect(receipt).toContain(B);
      expect(receipt).toContain(
        `This time the user has to confirm it themselves: tell them in this reply whose values it would remove (above, who wrote them and in which write), and hand them this address to confirm it in their browser, signed in as themselves (valid 10 minutes, once): ${url}. A confirm by you is refused; do not do it with their user session either. You can reject it yourself (pending_resolve ${id} reject), and the other writer's values then stay as they are.`,
      );
      expect(receipt).not.toContain("Once they agree: pending_resolve");
      expect(receipt).not.toContain("no value read now changes");
      const detail = renderStrict(
        "pending_show",
        await run(conn(A), "pending", { id }),
        new Date(clock),
      );
      expect(detail).toContain(
        `Only the user in person can take confirm: it would remove values another writer wrote. Tell them whose (above), and hand them this address to do it in their browser, signed in as themselves (valid 10 minutes, once): ${url}. Do not do it on their behalf; this connection can still reject it (pending_resolve ${id} reject).`,
      );
    },
    T,
  );

  it(
    "locally (no issuer): the receipt and the detail hand the user the command",
    async () => {
      const u = await anItem({ issuer: "local" });
      const id = u.pending[0].id as string;
      expect(u.pending[0].confirm_url).toBeUndefined();
      const receipt = renderStrict("record_undo", u, new Date(clock));
      expect(receipt).toContain(`hand them the command: saveslot pending resolve ${id} confirm.`);
      const detail = renderStrict(
        "pending_show",
        await run(conn(A), "pending", { id }, { issuer: "local" }),
        new Date(clock),
      );
      expect(detail).toContain(`hand them the command: saveslot pending resolve ${id} confirm.`);
      expect(detail).not.toContain("/confirm/");
    },
    T,
  );

  it(
    "an address that cannot be issued: the write still answered with its receipt, without it; told",
    async () => {
      const told: string[] = [];
      const u = await anItem({ issuer: "failing", warn: (e) => told.push(e) });
      expect(u.pending[0]).toMatchObject({ reason: "other_writer" });
      expect(u.pending[0].confirm_url).toBeUndefined();
      expect(typeof u.seq).toBe("number");
      expect(told).toEqual(["confirm_url_failed"]);
      const d = await run(
        conn(A),
        "pending",
        { id: u.pending[0].id },
        {
          issuer: "failing",
          warn: (e) => told.push(e),
        },
      );
      expect(d.user_session_only).toEqual(["confirm"]);
      expect(d.confirm_url).toBeUndefined();
      expect(told).toEqual(["confirm_url_failed", "confirm_url_failed"]);
    },
    T,
  );

  it(
    "a confirm the connection may not take: the text names the item, the page's address, and what it can still do",
    async () => {
      const u = await anItem();
      const id = u.pending[0].id as string;
      const error = await run(conn(A), "resolve", {
        id,
        decision: "confirm",
        item_ver: u.pending[0].item_ver,
      }).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toMatchObject({
        code: "insufficient_scope",
        detail: { required_scope: "user_session" },
      });
      const tenant = served();
      const ctx = { cursors, windows, now: () => clock, warn: () => {}, confirmUrl: issuer };
      // The connection's recorded reads, buffered ones written first.
      const reads = () => readsRecorded(bed.tenant, TENANT, A, clock);
      const before = await reads();
      const said = await inPersonOf(
        { principal: conn(A), ctx: ctx as never, tenant },
        error as never,
        { id, decision: "confirm" },
      );
      // Looked up, not read: the connection's reads are as they were.
      expect(await reads()).toBe(before);
      await run(conn(A), "pending", { id });
      expect(await reads()).toBe(before + 1);
      expect(said).toEqual({
        in_person: {
          item: id,
          decision: "confirm",
          local: false,
          type: "awaiting_confirmation",
          confirm_url: u.pending[0].confirm_url,
        },
      });
      const text = renderError({
        code: "insufficient_scope",
        message: "confirming this needs the user",
        required_scope: "user_session",
        ...said,
      });
      expect(text).toContain(
        `Only the user in person can take confirm on ${id}: it would remove values another writer wrote. Tell them, and hand them this address to do it in their browser, signed in as themselves (valid 10 minutes, once): ${u.pending[0].confirm_url}. Do not send it again, nor do it with their user session. This connection can still reject it (pending_resolve ${id} reject).`,
      );
      expect(text).not.toContain("the user can use a connection that may");
      const local = renderError({
        code: "insufficient_scope",
        required_scope: "user_session",
        in_person: { item: id, decision: "confirm", local: true },
      });
      expect(local).toContain(`hand them the command: saveslot pending resolve ${id} confirm.`);
      // The candidate the call took goes into what is said, so the command takes the same one; a
      // candidate that is not a number is not passed on.
      const locally = { ...ctx, confirmUrl: undefined };
      const taking = await inPersonOf(
        { principal: conn(A), ctx: locally as never, tenant },
        error as never,
        { id, decision: "take_candidate", candidate: 2 },
      );
      expect(taking["in_person"]).toMatchObject({ decision: "take_candidate", candidate: 2 });
      expect(
        renderError({
          code: "insufficient_scope",
          required_scope: "user_session",
          ...taking,
        }),
      ).toContain(
        `hand them the command: saveslot pending resolve ${id} take_candidate --candidate 2.`,
      );
      const notANumber = await inPersonOf(
        { principal: conn(A), ctx: locally as never, tenant },
        error as never,
        { id, decision: "take_candidate", candidate: "2" },
      );
      expect(notANumber["in_person"]).not.toHaveProperty("candidate");
    },
    T,
  );

  it(
    "confirmation_mismatch: the item as it is now carries its address",
    async () => {
      const u = await anItem();
      const id = u.pending[0].id as string;
      // An item_ver of this item at an earlier operation: what was read is not what is there now.
      const stale = String(u.pending[0].item_ver).replace(
        /\.(\d+)\.(\d+)$/,
        (_m, n, r) => `.${Number(n) - 1}.${r}`,
      );
      const error = (await run(conn(A), "resolve", {
        id,
        decision: "reject",
        item_ver: stale,
      }).then(
        () => undefined,
        (e: unknown) => e,
      )) as { code: string; detail: Record<string, Record<string, unknown>> };
      expect(error.code).toBe("confirmation_mismatch");
      // As the detail gives it to this connection: confirm is the user's, not its.
      expect(error.detail["current"]?.["decisions"]).toEqual(["reject"]);
      expect(error.detail["current"]?.["user_session_only"]).toEqual(["confirm"]);
      expect(error.detail["current"]?.["confirm_url"]).toBe(u.pending[0].confirm_url);
    },
    T,
  );

  it(
    "no address for an item without user_session_only, nor without the server's issuer",
    async () => {
      clock = later(60 * ++minute);
      const a = await run(conn(A), "write", {
        sv: 1,
        ops: [{ intent: "insert", table: "rows", set: { b: "plain", c: "x" } }],
      });
      expect(JSON.stringify(a)).not.toContain("confirm_url");
      const u = await anItem();
      const tenant = served();
      const local = (await runOperation({
        tenant,
        cursors,
        operation: "pending",
        call: kernelCall({
          principal: conn(A),
          tenant,
          operation: "pending",
          body: { id: u.pending[0].id },
          now: clock,
          windows,
          cursors,
        }),
        warn: () => {},
      })) as Record<string, unknown>;
      expect(local["user_session_only"]).toEqual(["confirm"]);
      expect(local["confirm_url"]).toBeUndefined();
    },
    T,
  );
});

describe("the page, pending_item", () => {
  it(
    "no login: to the login with a handle only; back by the handle to the page; the page as the user",
    async () => {
      const u = await anItem();
      const token = tokenOf(u.pending[0].confirm_url);
      const r = await get(`/confirm/${token}`);
      expect(r.status).toBe(302);
      expect(loginsBegun).toHaveLength(1);
      const back = loginsBegun[0] as string;
      expect(back).toMatch(/^\/oauth\/confirm\/[A-Za-z0-9_-]{22}$/);
      expect(back).not.toContain(token);
      expect(r.headers.get("location")).not.toContain(token);
      // Back from the login, signed in: on to the page.
      const again = await get(back, "s-0");
      expect(again.status).toBe(302);
      expect(again.headers.get("location")).toBe(`/confirm/${token}`);
      // Another account's login on the way back is told so, and not given the token.
      const other = await get(back, "s-9");
      expect(other.status).toBe(403);
      expect(other.headers.get("location")).toBeNull();
      expect(await other.text()).not.toContain(token);
      // The routes are logged by name, never by path.
      expect(logged.map((l) => l["route"])).toEqual([
        "confirm.page",
        "confirm.return",
        "confirm.return",
      ]);
      expect(JSON.stringify(logged)).not.toContain(token);
      expect(JSON.stringify(logged)).not.toContain(back.slice("/oauth/confirm/".length));
    },
    T,
  );

  it(
    "another account's user: only that it belongs to another account",
    async () => {
      const u = await anItem();
      const r = await get(`/confirm/${tokenOf(u.pending[0].confirm_url)}`, "s-9");
      expect(r.status).toBe(403);
      const html = await r.text();
      expect(html).toContain("This link belongs to another account.");
      expect(html).not.toContain(A);
      expect(html).not.toContain("form_token");
      expect((await row(tokenOf(u.pending[0].confirm_url)))?.shown_at).toBeNull();
    },
    T,
  );

  it(
    "the page: the login page's headers and the opener policy; the item, who asked and who wrote; its choices and Decline",
    async () => {
      const u = await anItem();
      const token = tokenOf(u.pending[0].confirm_url);
      const r = await get(`/confirm/${token}`, "s-0");
      expect(r.status).toBe(200);
      const policy = "content-security-policy";
      for (const [k, v] of PAGE_HEADERS) if (k !== policy) expect(r.headers.get(k)).toBe(v);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(r.headers.get("x-frame-options")).toBe("DENY");
      expect(r.headers.get("cross-origin-opener-policy")).toBe("same-origin");
      expect(r.headers.get("referrer-policy")).toBe("same-origin");
      const { html, action } = await formOf(r);
      expect(action).toBe(`/confirm/${token}`);
      // Who asked (A, the connection shown the address) and who wrote the write in it (A's undo).
      expect(html).toContain(A);
      expect(html).toContain("Signed in as Alex &lt;Example&gt;.");
      // What confirming would remove: B's value.
      expect(html).toContain("Confirming would remove these values");
      expect(html).toContain(`c: y — ${B}`);
      const choices = [...html.matchAll(/name="choice" value="([^"]+)"/g)].map((m) => m[1]);
      expect(choices).toEqual(["confirm", "reject", "decline"]);
      expect(html).not.toContain("<script");
      // One style, allowed by its hash and nothing wider; no element has one of its own.
      const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1] as string);
      expect(styles).toHaveLength(1);
      const hash = createHash("sha256")
        .update(styles[0] as string)
        .digest("base64");
      expect(r.headers.get(policy)).toBe(
        `default-src 'none'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; style-src 'sha256-${hash}'`,
      );
      expect(html).not.toMatch(/<[^>]*\sstyle=/);
      expect((await row(token))?.shown_at).toBe(clock);
      // GET does not use it.
      expect((await row(token))?.used_at).toBeNull();
    },
    T,
  );

  it(
    "a POST within a second of the page: refused, not used; after it, confirmed, used once",
    async () => {
      const u = await anItem();
      const id = u.pending[0].id;
      const token = tokenOf(u.pending[0].confirm_url);
      const page0 = await formOf(await get(`/confirm/${token}`, "s-0"));
      tick(999);
      const soon = await post(`/confirm/${token}`, "s-0", answer(page0, "confirm"));
      expect(soon.status).toBe(400);
      expect(await soon.text()).toContain("too quick");
      expect((await row(token))?.used_at).toBeNull();
      expect((await run(conn(A), "pending", { id })).status).toBe("open");
      // The page shown again with it: its new form, a second later.
      tick(1000);
      const page = await formOf(await get(`/confirm/${token}`, "s-0"));
      tick(1000);
      const done = await post(`/confirm/${token}`, "s-0", answer(page, "confirm"));
      expect(done.status).toBe(200);
      expect(done.headers.get("cache-control")).toBe("no-store");
      expect(await done.text()).toContain("Done: Confirm.");
      expect((await row(token))?.used_at).toBe(clock);
      const d = await run(conn(A), "pending", { id });
      expect(d.status).toBe("resolved");
      expect(d.resolution).toMatchObject({ decision: "confirm", actor: { id: USER } });
      // Used: told so, nothing more done.
      const twice = await post(`/confirm/${token}`, "s-0", answer(page, "confirm"));
      expect(twice.status).toBe(410);
      expect(await twice.text()).toContain("This link has been used.");
    },
    T,
  );

  it(
    "an Origin not this service's, or null: 403, nothing used",
    async () => {
      const u = await anItem();
      const token = tokenOf(u.pending[0].confirm_url);
      const page0 = await formOf(await get(`/confirm/${token}`, "s-0"));
      tick(2000);
      for (const origin of ["https://evil.example", "null"]) {
        const r = await post(`/confirm/${token}`, "s-0", answer(page0, "confirm"), { origin });
        expect(r.status).toBe(403);
      }
      expect((await row(token))?.used_at).toBeNull();
      const ok = await post(`/confirm/${token}`, "s-0", answer(page0, "reject"), { origin: EXT });
      expect(ok.status).toBe(200);
      expect((await run(conn(A), "pending", { id: u.pending[0].id })).resolution).toMatchObject({
        decision: "reject",
      });
    },
    T,
  );

  it(
    "Decline: used, nothing done; another account's POST: 403, nothing done or used",
    async () => {
      const u = await anItem();
      const token = tokenOf(u.pending[0].confirm_url);
      const page0 = await formOf(await get(`/confirm/${token}`, "s-0"));
      tick(2000);
      const other = await post(`/confirm/${token}`, "s-9", answer(page0, "confirm"));
      expect(other.status).toBe(403);
      expect((await row(token))?.used_at).toBeNull();
      const declined = await post(`/confirm/${token}`, "s-0", answer(page0, "decline"));
      expect(declined.status).toBe(200);
      expect(await declined.text()).toContain("Declined. Nothing was done.");
      expect((await row(token))?.used_at).toBe(clock);
      expect((await run(conn(A), "pending", { id: u.pending[0].id })).status).toBe("open");
      // Shown again, a new address.
      const again = await run(conn(A), "pending", { id: u.pending[0].id });
      expect(again.confirm_url).not.toBe(u.pending[0].confirm_url);
    },
    T,
  );

  it(
    "a form token of another page, or none: nothing done, the token not used",
    async () => {
      const u = await anItem();
      const v = await anItem();
      const token = tokenOf(u.pending[0].confirm_url);
      // The other page offers the same choices: only its token differs.
      const otherPage = await formOf(
        await get(`/confirm/${tokenOf(v.pending[0].confirm_url)}`, "s-0"),
      );
      await get(`/confirm/${token}`, "s-0");
      tick(2000);
      const wrong = await post(`/confirm/${token}`, "s-0", answer(otherPage, "confirm"));
      expect(wrong.status).toBe(400);
      expect(await wrong.text()).toContain("The page expired.");
      expect((await row(token))?.used_at).toBeNull();
      tick(2000);
      const none = await post(`/confirm/${token}`, "s-0", { choice: "confirm" });
      expect(none.status).toBe(403);
      expect((await row(token))?.used_at).toBeNull();
    },
    T,
  );

  it(
    "the page shown again elsewhere between a POST's read of the token and its use: the page again, not expired; the token not used",
    async () => {
      const u = await anItem();
      const id = u.pending[0].id;
      const token = tokenOf(u.pending[0].confirm_url);
      const page = await formOf(await get(`/confirm/${token}`, "s-0"));
      tick(2000);
      // Another tab shows the page while this POST is between reading the token and using it.
      const realUse = confirmations.use.bind(confirmations);
      confirmations.use = async (e, at) => {
        await confirmations.show(e, at);
        return realUse(e, at);
      };
      let r: Response;
      try {
        r = await post(`/confirm/${token}`, "s-0", answer(page, "confirm"));
      } finally {
        confirmations.use = realUse;
      }
      expect(r.status).toBe(400);
      const again = await formOf(r);
      expect(again.html).toContain("The page was opened again");
      expect(again.html).not.toContain("This link has expired");
      expect((await row(token))?.used_at).toBeNull();
      expect((await run(conn(A), "pending", { id })).status).toBe("open");
      // Its new form, a second later: confirmed.
      tick(2000);
      const done = await post(`/confirm/${token}`, "s-0", answer(again, "confirm"));
      expect(done.status).toBe(200);
      expect((await run(conn(A), "pending", { id })).status).toBe("resolved");
    },
    T,
  );

  it(
    "no login: nothing of whether the link was used or has expired; after the login, the account's user is told",
    async () => {
      const u = await anItem();
      const token = tokenOf(u.pending[0].confirm_url);
      const page = await formOf(await get(`/confirm/${token}`, "s-0"));
      tick(2000);
      expect((await post(`/confirm/${token}`, "s-0", answer(page, "decline"))).status).toBe(200);
      // Used: whoever holds the address, not signed in, is sent to the login, told nothing.
      const used = await get(`/confirm/${token}`);
      expect(used.status).toBe(302);
      expect(await used.text()).not.toMatch(/used|expired/);
      const back = loginsBegun.at(-1) as string;
      const owner = await get(back, "s-0");
      expect(owner.status).toBe(410);
      expect(await owner.text()).toContain("This link has been used.");
      // Expired: the same.
      const v = await anItem();
      const late = tokenOf(v.pending[0].confirm_url);
      tick(10 * 60 * 1000);
      const r = await get(`/confirm/${late}`);
      expect(r.status).toBe(302);
      expect(await r.text()).not.toMatch(/used|expired/);
      const after = await get(loginsBegun.at(-1) as string, "s-0");
      expect(after.status).toBe(410);
      expect(await after.text()).toContain("expired");
    },
    T,
  );

  it(
    "a token not issued: not valid; an expired one: said, nothing done",
    async () => {
      const r = await get(`/confirm/${"A".repeat(22)}`, "s-0");
      expect(r.status).toBe(404);
      const u = await anItem();
      const token = tokenOf(u.pending[0].confirm_url);
      tick(10 * 60 * 1000);
      const late = await get(`/confirm/${token}`, "s-0");
      expect(late.status).toBe(410);
      expect(await late.text()).toContain("expired");
    },
    T,
  );
});

describe("the page's framework, with a stand-in kind", () => {
  const stand = (o: Partial<ConfirmationKindHandler> & { versionNow?: () => string }) => {
    const k: ConfirmationKindHandler = {
      kind: "pending_item",
      show: async (c) => ({
        open: true,
        html: `<p>object ${c.entry.object} at ${c.entry.version}</p>`,
        choices: [{ value: "go", label: "Go" }],
      }),
      execute: async () => ({ mismatch: true, version: o.versionNow?.() ?? "v2" }),
      result: () => "<p>done</p>",
      renewOnMismatch: true,
      ...o,
    };
    return new Map([[k.kind, k]]);
  };
  const issued = async (version: string) =>
    tokenOf(
      await confirmations.issue(
        {
          tenant: TENANT,
          account: USER,
          kind: "pending_item",
          object: `pi_${"F".repeat(16)}`,
          version,
          issuer: A,
        },
        clock,
      ),
    );

  it(
    "a version that no longer matches: the token used, a new one at the version now, the page again",
    async () => {
      kinds = stand({ versionNow: () => "v2" });
      const token = await issued("v1");
      const page0 = await formOf(await get(`/confirm/${token}`, "s-0"));
      tick(2000);
      const r = await post(`/confirm/${token}`, "s-0", answer(page0, "go"));
      expect(r.status).toBe(409);
      const next = await formOf(r);
      expect(next.html).toContain("The item changed since this page was shown");
      expect(next.html).toContain("at v2");
      expect(next.action).not.toBe(`/confirm/${token}`);
      expect((await row(token))?.used_at).toBe(clock);
      const renewed = next.action.slice("/confirm/".length);
      expect((await row(renewed))?.shown_at).toBe(clock);
      // The detail at v2 gives the same new token back.
      expect(await issued("v2")).toBe(renewed);
    },
    T,
  );

  it(
    "a kind that needs a fresh login: refused, nothing executed, the token not used",
    async () => {
      let executed = 0;
      kinds = stand({
        needsFreshLogin: true,
        execute: async () => {
          executed++;
          return { done: true, result: {} };
        },
      });
      const token = await issued("v3");
      const r = await get(`/confirm/${token}`, "s-0");
      expect(r.status).toBe(403);
      expect(await r.text()).toContain("needs a new sign-in");
      tick(2000);
      const p = await post(`/confirm/${token}`, "s-0", { form_token: "x", choice: "go" });
      expect(p.status).toBe(403);
      expect(executed).toBe(0);
      expect((await row(token))?.used_at).toBeNull();
    },
    T,
  );

  it(
    "a choice the page did not offer: nothing executed, the token not used; the list of choices changed in the form: the same",
    async () => {
      const executed: string[] = [];
      kinds = stand({
        execute: async (_c, choice) => {
          executed.push(choice);
          return { done: true, result: {} };
        },
      });
      const token = await issued("v4");
      const page = await formOf(await get(`/confirm/${token}`, "s-0"));
      tick(2000);
      const r = await post(`/confirm/${token}`, "s-0", answer(page, "other"));
      expect(r.status).toBe(400);
      expect(executed).toEqual([]);
      expect((await row(token))?.used_at).toBeNull();
      // The choices the form says it offered, changed to let the other in: refused as well.
      const again = await formOf(await get(`/confirm/${token}`, "s-0"));
      tick(2000);
      const forged = await post(`/confirm/${token}`, "s-0", {
        ...answer(again, "other"),
        offered: "go other",
      });
      expect(forged.status).toBe(400);
      expect(executed).toEqual([]);
      expect((await row(token))?.used_at).toBeNull();
      // One it offered: executed.
      const third = await formOf(await get(`/confirm/${token}`, "s-0"));
      tick(2000);
      const ok = await post(`/confirm/${token}`, "s-0", answer(third, "go"));
      expect(ok.status).toBe(200);
      expect(executed).toEqual(["go"]);
    },
    T,
  );
});

describe("the page, pending_item: a schema change the slot's policy leaves to the user", () => {
  const user: Principal = {
    kind: "user",
    actor: USER,
    scopes: SCOPES,
    visibility: { kind: "all" },
  };
  const ONLY = [{ type: "schema_change", decision: "confirm" }];

  it(
    "the draft's receipt gives the address; the connection's confirm is refused; the page lists the changes and the user confirms there",
    async () => {
      clock = later(60 * ++minute);
      // A table to drop, added by the user, then the policy set by the user's session.
      const now = (await run(user, "catalog", { level: "schema", slot: "ledger" })).document;
      await run(user, "schema_draft", {
        document: {
          ...now,
          tables: [
            ...now.tables,
            {
              name: "spare",
              kind: "base",
              description: "a spare table",
              time: { type: "none" },
              fields: [{ name: "b", type: "text", description: "b" }],
            },
          ],
        },
      });
      await run(user, "policy.set", { slot: "ledger", user_session_only: ONLY });
      try {
        const doc = (await run(conn(A), "catalog", { level: "schema", slot: "ledger" })).document;
        const d = await run(conn(A), "schema_draft", {
          document: {
            ...doc,
            tables: doc.tables.filter((t: { name: string }) => t.name !== "spare"),
            drop_tables: ["spare"],
          },
        });
        expect(d.outcome).toBe("pending");
        expect(d.item.user_session_only).toEqual(["confirm"]);
        expect(d.item.confirm_url).toMatch(/^https:\/\/saveslot\.example\/confirm\//);
        // The MCP text hands the user the address, and says why.
        const text = renderStrict("slot_create", d, new Date(clock));
        expect(text).toContain("Only the user in person can confirm it");
        expect(text).toContain(
          "the slot's policy leaves schema changes that take away or change what they see to them",
        );
        expect(text).toContain(d.item.confirm_url);
        expect(text).not.toContain(`pending_resolve ${d.item.id} confirm`);
        const refused = (await run(conn(A), "resolve", {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        }).then(
          () => undefined,
          (e: unknown) => e,
        )) as { code: string; detail: Record<string, unknown> };
        expect(refused.code).toBe("insufficient_scope");
        expect(refused.detail["required_scope"]).toBe("user_session");
        // The page: the changes, and the user's choices.
        const token = tokenOf(d.item.confirm_url);
        const page = await formOf(await get(`/confirm/${token}`, "s-0"));
        expect(page.html).toContain("Changes to the slot&#39;s structure");
        expect(page.html).toContain("drop_table: spare");
        const choices = [...page.html.matchAll(/name="choice" value="([^"]+)"/g)].map((m) => m[1]);
        expect(choices).toEqual(["confirm", "reject", "decline"]);
        tick(1000);
        const done = await post(`/confirm/${token}`, "s-0", answer(page, "confirm"));
        expect(done.status).toBe(200);
        const after = (await run(user, "catalog", { level: "schema", slot: "ledger" })).document;
        expect(after.tables.map((t: { name: string }) => t.name)).not.toContain("spare");
      } finally {
        await run(user, "policy.set", { slot: "ledger", user_session_only: [] });
      }
    },
    T,
  );
});

// The web viewer's session (13-web-viewer/02-sessions §3): the user principal, given an item's
// address as a connection is, the viewer recorded as the issuer; refused a decision of the item's
// user_session_only as an operation outside its set; its reads recorded nowhere, and nothing falls
// back on the user session's.
describe("the web viewer's session and an item only the user may confirm", () => {
  const user: Principal = {
    kind: "user",
    actor: USER,
    scopes: SCOPES,
    visibility: { kind: "all" },
  };
  const web = { web: true } as const;
  /** The refusal, whole, or undefined when answered. */
  const refusalOf = (p: Promise<unknown>) =>
    p.then(
      () => undefined,
      (e: { code: string; message: string; detail: unknown }) => ({
        code: e.code,
        message: e.message,
        detail: e.detail,
      }),
    );
  const outside = () => {
    const e = outsideWebSet();
    return { code: e.code, message: e.message, detail: e.detail };
  };
  const lastReads = async () =>
    Number(
      (
        await bed.tenant.read((tx) =>
          tx.query<{ n: number }>("SELECT count(*)::int AS n FROM last_read WHERE actor = $1", [
            USER,
          ]),
        )
      ).rows[0]?.n,
    );
  const issuerOf = async (url: string) =>
    (
      await bed.control.read((tx) =>
        tx.query<{ issuer: string }>("SELECT issuer FROM confirmations WHERE hash = $1", [
          tokenHash(tokenOf(url)),
        ]),
      )
    ).rows[0]?.issuer;

  it(
    "server mode: the detail carries confirm_url, issued by the viewer, the same again; its decisions leave out user_session_only; the page says it came from the viewer",
    async () => {
      const u = await anItem();
      const id = u.pending[0].id as string;
      const reads = await readsRecorded(bed.tenant, TENANT, USER, clock);
      const last = await lastReads();
      const d = await run(user, "pending", { id }, web);
      expect(d.user_session_only).toEqual(["confirm"]);
      expect(d.decisions).toEqual(["reject"]);
      expect(d.confirm_url).toMatch(/^https:\/\/saveslot\.example\/confirm\/[A-Za-z0-9_-]{22}$/);
      expect(d.confirm_url).not.toBe(u.pending[0].confirm_url);
      expect(await issuerOf(d.confirm_url)).toBe(WEB_ISSUER);
      expect((await run(user, "pending", { id }, web)).confirm_url).toBe(d.confirm_url);
      // Its reads of the detail recorded nowhere.
      expect(await readsRecorded(bed.tenant, TENANT, USER, clock)).toBe(reads);
      expect(await lastReads()).toBe(last);
      // The user session's detail lists every decision (it takes them all).
      expect((await run(user, "pending", { id })).decisions).toContain("confirm");
      // The confirmation page reads the item as the user: recorded (it is no web session).
      const beforePage = await readsRecorded(bed.tenant, TENANT, USER, clock);
      const html = await (await get(`/confirm/${tokenOf(d.confirm_url)}`, "s-0")).text();
      expect(await readsRecorded(bed.tenant, TENANT, USER, clock)).toBe(beforePage + 1);
      expect(html).toContain("Opened from the web viewer.");
      expect(html).not.toContain("Asked by the connection");
    },
    T,
  );

  it(
    "a user_session_only decision the user session took under a key: the web session's identical request and key refused whole, before the idempotency record, not replayed",
    async () => {
      const u = await anItem();
      const id = u.pending[0].id as string;
      const d = await run(user, "pending", { id });
      expect(d.user_session_only).toEqual(["confirm"]);
      const confirm = { id, decision: "confirm", item_ver: d.item_ver };
      const key = `confirm-${id}`;
      const first = await run(user, "resolve", confirm, { idempotencyKey: key });
      expect(first).toMatchObject({ id, decision: "confirm" });
      // Sent again by the user session: replayed.
      expect(await run(user, "resolve", confirm, { idempotencyKey: key })).toMatchObject({
        replayed: true,
      });
      // The same principal through the web session, the same request and key: refused as an
      // operation outside the set, whole; and so without the key (a repeat on the resolved item).
      expect(
        await refusalOf(run(user, "resolve", confirm, { ...web, idempotencyKey: key })),
      ).toEqual(outside());
      expect(await refusalOf(run(user, "resolve", confirm, web))).toEqual(outside());
    },
    T,
  );

  it(
    "local mode: no confirm_url",
    async () => {
      const u = await anItem({ issuer: "local" });
      const d = await run(user, "pending", { id: u.pending[0].id }, { issuer: "local", ...web });
      expect(d.user_session_only).toEqual(["confirm"]);
      expect(d).not.toHaveProperty("confirm_url");
    },
    T,
  );

  it(
    "resolve: a user_session_only decision refused as outside the set, whole; an allowed one taken; without item_ver read_first though the user session read it",
    async () => {
      const u = await anItem();
      const id = u.pending[0].id as string;
      const d = await run(user, "pending", { id }, web);
      const confirm = { id, decision: "confirm", item_ver: d.item_ver };
      expect(await refusalOf(run(user, "resolve", confirm, web))).toEqual(outside());
      // The user session read the item first (over /v1): the web session's resolve without
      // item_ver does not fall back on that read.
      await run(user, "pending", { id });
      expect(await refusalOf(run(user, "resolve", { id, decision: "reject" }, web))).toEqual({
        code: "read_first",
        message: expect.any(String),
        detail: { reason: "no_read", target: "item", ref: id, param: "item_ver" },
      });
      // A stale item_ver: confirmation_mismatch, its current detail as the web session's, and that
      // detail not recorded as read.
      const reads = await readsRecorded(bed.tenant, TENANT, USER, clock);
      const last = await lastReads();
      const [head, op, rc] = (d.item_ver as string).split(".");
      const stale = `${head}.${Number(op) - 1}.${rc}`;
      const mismatch = (await refusalOf(
        run(user, "resolve", { id, decision: "reject", item_ver: stale }, web),
      )) as { code: string; detail: { current: { decisions: string[] } } };
      expect(mismatch.code).toBe("confirmation_mismatch");
      expect(mismatch.detail.current.decisions).toEqual(["reject"]);
      expect(await readsRecorded(bed.tenant, TENANT, USER, clock)).toBe(reads);
      expect(await lastReads()).toBe(last);
      // The decision it may take, with the detail's item_ver: taken.
      const done = await run(
        user,
        "resolve",
        { id, decision: "reject", item_ver: d.item_ver },
        web,
      );
      expect(done).toMatchObject({ id, decision: "reject" });
    },
    T,
  );
});
