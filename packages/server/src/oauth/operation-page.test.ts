// The confirmation page of an operation where the real server's tests do not reach
// (packages/daemon/src/confirmations.test.ts has the rest; 13-web-viewer/08-reverification «The
// confirmation page»): an external login whose platform does not ask the person again, a tenant not
// to be had, and an error that leaves it unknown whether it was done. Over HTTP on a real control
// database and tenant; the sign-in is the test's own. Fictional IDs and names.

import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CONFIRM_KEY_PURPOSE,
  Confirmations,
  ControlPendingOperations,
  type CurrentUser,
  CursorKeys,
  DEFAULT_APP_ROLE,
  type IdentityProvider,
  initWebTables,
  type ServedTenant,
  serverUserCaller,
  voidPendingOf,
  WEB_ISSUER,
} from "@fluxvita/saveslot-service";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type OAuthTestBed, oauthTestBed } from "../../../service/src/oauth.fixture.ts";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { handleOAuth } from "./routes.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-operation-page-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const EXT = "https://saveslot.example";
const TENANT = `tn_${"5".repeat(26)}` as const;
const USER = `u_${"4".repeat(26)}` as const;
const FAR = "2099-01-01T00:00:00.000Z";
const soon = (ms: number) => new Date(Date.now() + ms).toISOString();
let signIns = 0;
const FIRST_SIGN_IN = Date.now() + 3_600_000;
/**
 * When the person signed in, another instant each time: the page takes two of one instant for one
 * signing in, which carries out one operation. Counted, not read from the clock, as the instants of
 * two tests could then be the same one. An hour ahead, so newer than any operation asked for here.
 */
const newSignIn = () => new Date(FIRST_SIGN_IN + ++signIns * 1000).toISOString();

let bed: OAuthTestBed;
let server: Server;
let base: string;
let confirmations: Confirmations;
let pending: ControlPendingOperations;
let who: CurrentUser;
let told: string[] = [];
/** The same with what each was given. */
let warned: unknown[] = [];
/** What stands between the page and the tenant; none, the tenant as it is. */
let lend: ((t: ServedTenant) => ServedTenant | Promise<ServedTenant>) | undefined;
/** Given each response before the page writes to it. */
let answering: ((res: ServerResponse) => void) | undefined;

/** A login of the external provider: its row, and when the person signed in at the platform. */
const external = (session: string, authenticatedAt: string): CurrentUser => ({
  user: USER,
  session,
  name: "robin",
  expiresAt: FAR,
  sid: "p1",
  createdAt: soon(1000),
  authenticatedAt,
});

beforeAll(async () => {
  bed = await oauthTestBed({
    backend: testBackend(),
    dir: root,
    tenant: TENANT,
    user: USER,
    now: new Date().toISOString(),
    external: EXT,
    fetchClient: async () => {
      throw new Error("no client document is fetched here");
    },
  });
  await initWebTables(bed.control);
  const keyFile = join(root, "handle-key");
  await CursorKeys.createFile(keyFile);
  const cursors = await CursorKeys.fromFile(keyFile);
  confirmations = new Confirmations({
    store: bed.oauth,
    keys: cursors.derive(CONFIRM_KEY_PURPOSE),
    external: EXT,
  });
  pending = new ControlPendingOperations(bed.control);
  const identity = {
    currentUser: async () => who,
    userState: async () => "active",
    beginLogin: async (_: unknown, returnTo: string) => ({ kind: "redirect", location: returnTo }),
    inLogin: (_u: string, _l: string, _n: string, fn: (tx: never) => Promise<unknown>) =>
      bed.control.write((tx) => fn(tx as never)),
    paths: new Set<string>(),
  } as unknown as IdentityProvider;
  server = createServer((req, res) => {
    answering?.(res);
    void handleOAuth(req, res, {
      deps: bed.deps,
      identity,
      remote: () => "192.0.2.7",
      now: () => new Date().toISOString(),
      log: () => {},
      warn: (event, fields) => {
        told.push(event);
        warned.push({ event, ...fields });
      },
      confirmations,
      pending,
      userCaller: (tenant, user) => {
        const caller = serverUserCaller({
          control: bed.cp,
          appRole: DEFAULT_APP_ROLE,
          pool: bed.deps.pool,
          tenant,
          user,
        });
        return {
          use: async (fn) => {
            if (lend === undefined) return caller.use(fn);
            const between = lend;
            return caller.use(async (t, principal) => {
              const given = await between(t);
              return fn(given, principal);
            });
          },
        };
      },
      cursors,
      windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, T);
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await bed?.close();
}, T);

let n = 0;
beforeEach(async () => {
  lend = undefined;
  answering = undefined;
  told = [];
  warned = [];
  n++;
  await bed.control.write((tx) =>
    tx.query(
      `INSERT INTO web_sessions (token_hash, user_id, login, login_sid, name, code_hash,
           established_at, expires_at) VALUES ($1, $2, $1, 'p1', 'robin', $1, $3, $4)`,
      [`s${n}`, USER, new Date().toISOString(), FAR],
    ),
  );
});

/** A share to confirm, as it is recorded. */
const SHARE = {
  v: 1,
  artifact: { id: "ar_1111111111111111", title: "Weekly runs" },
  slot: { id: "s_1111111111111111", name: "running" },
  columns: { runs: ["distance"] },
  params: [],
  invitation: "in_1111111111111111",
  acceptance: "a",
} as const;

/** One asked for: its ID, its name and its page. */
const ask = async (name: string, exported = false, shares = false) => {
  const p = await pending.begin({
    user: USER,
    tenant: TENANT,
    asker: { from: "viewer", session: `s${n}` },
    ...(shares
      ? { kind: "artifact.share_confirm", params: SHARE }
      : exported
        ? { kind: "export", params: { v: 1 } }
        : {
            kind: "connections.issue",
            params: { v: 1, name, scopes: ["saveslot.read"], slots: "all" },
          }),
  });
  const url = await confirmations.issue(
    {
      tenant: TENANT,
      account: USER,
      kind: "operation",
      object: p.id,
      version: p.paramsHash,
      issuer: WEB_ISSUER,
    },
    new Date().toISOString(),
  );
  return { id: p.id, page: new URL(url).pathname };
};
const get = async (path: string) => {
  const r = await fetch(`${base}${path}`, { redirect: "manual" });
  return { status: r.status, text: await r.text(), to: r.headers.get("location") ?? "" };
};
/** The answer to `choice` pressed on a page read long enough ago, its body not read. */
const submit = async (html: string, choice: string) => {
  const field = (re: RegExp) => re.exec(html)?.[1] ?? "";
  await bed.control.write((tx) =>
    tx.query("UPDATE confirmations SET shown_at = $1 WHERE shown_at IS NOT NULL", [soon(-5000)]),
  );
  return fetch(`${base}${field(/<form method="post" action="([^"]+)"/)}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: EXT },
    body: new URLSearchParams({
      form_token: field(/name="form_token" value="([^"]+)"/),
      offered: field(/name="offered" value="([^"]+)"/),
      choice,
    }).toString(),
  });
};
const press = async (html: string, choice: string) => {
  const r = await submit(html, choice);
  return { status: r.status, text: await r.text() };
};
const statusOf = async (id: string) => (await pending.get(USER, id))?.status;
const DO = 'value="do"';

it("a platform that does not ask again: its new login is the same signing in, and carries out no second one", async () => {
  const [x, y] = [await ask("phone"), await ask("tablet")];
  const signedIn = newSignIn();
  who = external("l1", signedIn);
  expect((await press((await get(x.page)).text, "do")).status).toBe(200);
  // Asked to sign in again, the platform signs another assertion of the same signing in.
  const link = /<a href="([^"]+)">/.exec((await get(y.page)).text)?.[1] as string;
  const back = (await get(link)).to;
  who = external("l2", signedIn);
  expect((await get(back)).to).toBe(y.page);
  const page = (await get(y.page)).text;
  expect(page).not.toContain(DO);
  // Why not, the link to do it in full, and the command line beside it.
  expect(page).toContain("a sign-in from before");
  expect(/<a href="([^"]+)">/.exec(page)?.[1]).toBe(link);
  expect(page).toContain(`saveslot approve ${y.id}`);
  expect(await statusOf(y.id)).toBe("waiting");
  // The link once more, and the same signing in again: still not, nor by a form made to offer it.
  const again = (await get(link)).to;
  who = external("l2b", signedIn);
  const twice = (await get((await get(again)).to)).text;
  expect(twice).not.toContain(DO);
  expect((await press(twice, "do")).status).toBe(400);
  const made = (await get(y.page)).text.replace(
    'name="offered" value="decline"',
    'name="offered" value="do decline"',
  );
  expect(made).toContain('value="do decline"');
  expect((await press(made, "do")).status).toBe(403);
  expect(await statusOf(y.id)).toBe("waiting");
  // Signed in for it after all.
  who = external("l3", newSignIn());
  expect((await press((await get(y.page)).text, "do")).status).toBe(200);
  expect(await statusOf(y.id)).toBe("executed");
});

it("a share asked for by a version that shared by an invitation: only refusing is offered", async () => {
  const { id, page } = await ask("share", false, true);
  who = external("l5", newSignIn());
  const { status, text } = await get(page);
  expect(status).toBe(200);
  expect(text).toContain("Weekly runs");
  expect(text).not.toContain(DO);
  expect(text).toContain('value="decline"');
  // Pressed all the same: not taken.
  expect((await press(text, "do")).status).toBe(400);
  expect(await statusOf(id)).toBe("waiting");
  expect((await press((await get(page)).text, "decline")).status).toBe(200);
  expect(await statusOf(id)).toBe("rejected");
});

it("the tenant not to be had: nothing is done, it waits again, and the page there can do it", async () => {
  const { id, page } = await ask("watch");
  who = external("l4", newSignIn());
  const shown = (await get(page)).text;
  lend = () => {
    throw new Error("unreachable");
  };
  const r = await press(shown, "do");
  lend = undefined;
  expect([r.status, r.text.includes("nothing was done. You can try again")]).toEqual([503, true]);
  expect(told).toContain("confirmation_released");
  expect(await statusOf(id)).toBe("waiting");
  // The link was used: a new one, under the same signing in, which has carried out nothing.
  expect((await get(page)).status).toBe(410);
  expect((await press(r.text, "do")).status).toBe(200);
  expect(await statusOf(id)).toBe("executed");
});

it("the web session signed out while the tenant was not to be had: it no longer waits", async () => {
  const { id, page } = await ask("glasses");
  who = external("l5", newSignIn());
  const shown = (await get(page)).text;
  lend = async () => {
    await bed.control.write((tx) => voidPendingOf(tx, [`s${n}`]));
    throw new Error("unreachable");
  };
  const r = await press(shown, "do");
  expect([r.status, r.text.includes("no longer waiting"), r.text.includes("<form")]).toEqual([
    410,
    true,
    false,
  ]);
  expect(await statusOf(id)).toBe("voided");
});

it("an error that is not the contract's once it had begun: it may have been done", async () => {
  const { id, page } = await ask("clock");
  who = external("l6", newSignIn());
  const shown = (await get(page)).text;
  lend = (t) => ({
    ...t,
    connections: {
      ...t.connections,
      issue: async () => {
        throw new Error("the connection to the database was lost");
      },
    },
  });
  const r = await press(shown, "do");
  expect([r.status, r.text.includes("it may have been done")]).toEqual([500, true]);
  expect(r.text).not.toContain("Nothing was changed");
  expect(told).toContain("confirmation_unsure");
  expect(await statusOf(id)).toBe("failed");
});

describe("an export", () => {
  /** The tenant with `before` run ahead of each of the export's reads, counted from 1. */
  const reads = (before: (nth: number) => Promise<void>) => {
    let nth = 0;
    lend = (t) => ({
      ...t,
      store: new Proxy(t.store, {
        get(store, key) {
          if (key === "read")
            return async (fn: never) => {
              await before(++nth);
              return store.read(fn);
            };
          const v = Reflect.get(store, key, store);
          return typeof v === "function" ? v.bind(store) : v;
        },
      }),
    });
  };
  const lost = new Error("the connection to the database was lost");

  it("the tenant not to be had: no file, it waits again, and the page there downloads it", async () => {
    const { id, page } = await ask("", true);
    who = external("e1", newSignIn());
    const shown = (await get(page)).text;
    lend = () => {
      throw new Error("unreachable");
    };
    const r = await press(shown, "do");
    lend = undefined;
    expect([r.status, r.text.includes("nothing was done. You can try again")]).toEqual([503, true]);
    expect(await statusOf(id)).toBe("waiting");
    const file = await press(r.text, "do");
    expect([file.status, JSON.parse(file.text.split("\n")[0] as string)]).toEqual([
      200,
      expect.any(Object),
    ]);
    expect(await statusOf(id)).toBe("executed");
  });

  it("signing in again that came back no newer: the command it gives writes to a file", async () => {
    const { id, page } = await ask("", true);
    who = external("e0", new Date(Date.now() - 3_600_000).toISOString());
    const link = /<a href="([^"]+)">/.exec((await get(page)).text)?.[1] as string;
    await get((await get(link)).to);
    const { text } = await get(page);
    expect(text).toContain(`saveslot approve ${id} -o &lt;file&gt; [--encrypt]`);
    // Once, not beside the words of a page that can carry it out.
    expect(text.split(`saveslot approve ${id}`)).toHaveLength(2);
    expect(text).not.toContain(DO);
  });

  it("failed before its first line: the page says that no file was given", async () => {
    const { id, page } = await ask("", true);
    who = external("e2", newSignIn());
    const shown = (await get(page)).text;
    reads(async () => {
      throw lost;
    });
    const r = await submit(shown, "do");
    expect([r.status, r.headers.get("content-disposition")]).toEqual([500, null]);
    expect(await r.text()).toContain("no file was given");
    expect(await statusOf(id)).toBe("failed");
  });

  it("is executed once the download has begun; cut off after that, its answer has no end", async () => {
    const { id, page } = await ask("", true);
    who = external("e3", newSignIn());
    const shown = (await get(page)).text;
    let fail!: () => void;
    const gate = new Promise<void>((r) => {
      fail = r;
    });
    reads(async (nth) => {
      if (nth === 1) return;
      await gate;
      throw lost;
    });
    const r = await submit(shown, "do");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toContain("attachment");
    await vi.waitFor(async () => expect(await statusOf(id)).toBe("executed"));
    fail();
    await expect(r.text()).rejects.toThrow();
    expect(await statusOf(id)).toBe("executed");
    expect((await get(page)).text).toContain("The download was started from here before");
  });

  it("pressed twice: one file, and the other answer says that the download was started", async () => {
    const { id, page } = await ask("", true);
    who = external("e5", newSignIn());
    const shown = (await get(page)).text;
    // The first is held before its first line, claimed and not begun.
    let go!: () => void;
    const gate = new Promise<void>((r) => {
      go = r;
    });
    let reached!: () => void;
    const there = new Promise<void>((r) => {
      reached = r;
    });
    reads(async (nth) => {
      if (nth > 1) return;
      reached();
      await gate;
    });
    const first = press(shown, "do");
    await there;
    expect(await statusOf(id)).toBe("executing");
    const second = await press(shown, "do");
    go();
    expect([second.status, second.text.includes("The download was started from here")]).toEqual([
      410,
      true,
    ]);
    expect((await first).status).toBe(200);
  });

  it("sent twice at once: the same, whichever is first", async () => {
    for (let i = 0; i < 5; i++) {
      const { page } = await ask("", true);
      who = external(`f${i}`, newSignIn());
      const shown = (await get(page)).text;
      const both = await Promise.all([press(shown, "do"), press(shown, "do")]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 410]);
      expect(both.find((r) => r.status === 410)?.text).toContain(
        "The download was started from here",
      );
    }
  });

  it("waits 5 minutes for a browser that takes nothing: it may be asking where to save the file", async () => {
    const { page } = await ask("", true);
    who = external("e4", newSignIn());
    const shown = (await get(page)).text;
    // Every write is one the browser has not taken yet, and takes in a moment.
    answering = (res) => {
      const write = res.write.bind(res);
      res.write = ((chunk: Buffer) => {
        write(chunk);
        setImmediate(() => res.emit("drain"));
        return false;
      }) as typeof res.write;
    };
    const timers = vi.spyOn(globalThis, "setTimeout");
    try {
      expect((await press(shown, "do")).status).toBe(200);
      const waits = timers.mock.calls.map((c) => c[1]);
      expect(waits).toContain(5 * 60_000);
      expect(waits).not.toContain(30_000);
    } finally {
      timers.mockRestore();
    }
  });
});
