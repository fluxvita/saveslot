// Opening what someone else shares and evaluating it with a view credential (12-artifacts/
// 07-public-links «8. The sandboxed page, the relay page and the endpoints»). Which share an account
// opens is share-open.test.ts's. Fictional data.

import { randomBytes } from "node:crypto";
import { beforeEach, expect, it } from "vitest";
import { linkTokenHash } from "../artifact-links.ts";
import type { ContractError } from "../contract-error.ts";
import type { UserId } from "../control-plane.ts";
import type { Opened } from "./share-open.ts";
import { SharedViews } from "./shared-views.ts";

const KEY = `k${"0".repeat(16)}`;
const who = { user: "u_sam" as UserId, session: "ab12" };
const SHARED = { is: "shared", share: "sh_1", tenant: "t_1", artifact: "ar_1", viewer: "v_1" };
const TOKEN = randomBytes(32).toString("base64url");

let opened: Opened;
let stands: boolean;
let broken: boolean;
let now: string;
let asked: unknown[];
let evaluated: unknown[];
const views = (verifyEmailUrl?: string) =>
  new SharedViews({
    opening: {
      open: async (...a) => {
        asked.push(a);
        if (broken) throw new Error("connection lost");
        return opened;
      },
      stillOpen: async (o) => {
        asked.push(o);
        if (broken) throw new Error("connection lost");
        return stands ? (SHARED as never) : undefined;
      },
    },
    warn: () => {},
    shared: {
      evaluate: async (...a) => {
        evaluated.push(a);
        return { share: "sh_1" as never, available: false };
      },
    },
    keys: { current: KEY, byId: new Map([[KEY, randomBytes(32)]]) },
    now: () => now,
    ...(verifyEmailUrl !== undefined ? { verifyEmailUrl } : {}),
  });
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "answered",
    (e: ContractError) => ({ code: e.code, ...e.detail }),
  );

beforeEach(() => {
  opened = SHARED as Opened;
  stands = true;
  broken = false;
  now = "2026-12-12T17:30:00.000Z";
  [asked, evaluated] = [[], []];
});

it("a credential for the share alone, asked about again each time it is used", async () => {
  const v = views();
  const r = await v.open(who, { token: TOKEN });
  expect(asked).toEqual([[{ linkHash: linkTokenHash(TOKEN) }, "ab12"]]);
  expect(r).toEqual({ view: expect.any(String), expires_at: "2026-12-12T18:30:00.000Z" });
  const { view } = r as { view: string };
  await v.evaluate({ view, params: { kind: "plum" }, ifNoneMatch: "e" });
  expect(asked[1]).toMatchObject({ share: "sh_1", ...who });
  expect(evaluated).toEqual([
    ["u_sam", { share: "sh_1", params: { kind: "plum" }, ifNoneMatch: "e" }],
  ]);
  // Taken back, or signed out: as if there were none.
  stands = false;
  expect(await refusal(v.evaluate({ view }))).toEqual({ code: "not_found", reason: "share" });
  expect(evaluated).toHaveLength(1);
});

it("one whose hour is over, one signed elsewhere and what is none: told apart from a share that is gone, and nothing is looked up", async () => {
  const v = views();
  const { view } = (await v.open(who, { share: "sh_1" })) as { view: string };
  const { view: other } = (await views().open(who, { share: "sh_1" })) as { view: string };
  asked = [];
  now = "2026-12-12T18:30:00.000Z";
  for (const x of [view, other, "", undefined, 7])
    expect(await refusal(v.evaluate({ view: x }))).toEqual({
      code: "unauthenticated",
      reason: "view_expired",
    });
  expect([asked, evaluated]).toEqual([[], []]);
});

it("the owner is told which is theirs; who may see nothing, the same whatever the reason but for their own address", async () => {
  opened = { is: "own", artifact: "ar_1" };
  expect(await views().open(who, { token: TOKEN })).toEqual({ own: "ar_1" });
  const NONE = { code: "not_found", reason: "share" };
  opened = { is: "none", noEmail: false };
  expect(await refusal(views("https://id.example/email").open(who, { token: "no" }))).toEqual(NONE);
  opened = { is: "none", noEmail: true };
  expect(await refusal(views().open(who, { token: "no" }))).toEqual({
    ...NONE,
    no_verified_email: true,
  });
  expect(await refusal(views("https://id.example/email").open(who, { token: "no" }))).toEqual({
    ...NONE,
    no_verified_email: true,
    verify_email_url: "https://id.example/email",
  });
});

it("whose sign-in is too long ago for its address is told that, and not to verify one", async () => {
  opened = { is: "none", noEmail: false, emailExpired: true };
  expect(await refusal(views("https://id.example/email").open(who, { token: "no" }))).toEqual({
    code: "not_found",
    reason: "share",
    verified_email_expired: true,
  });
});

it("opened by one of the two, named once", async () => {
  for (const p of [{}, { token: TOKEN, share: "sh_1" }, { token: 7 }, { next: "/" }])
    expect(await refusal(views().open(who, p))).toMatchObject({ code: "invalid_argument" });
  expect(asked).toEqual([]);
});

it("the control database cannot be read: to be tried again, opening and evaluating", async () => {
  const v = views();
  const { view } = (await v.open(who, { token: TOKEN })) as { view: string };
  broken = true;
  const busy = { code: "unavailable", reason: "busy", retry_after: 1 };
  expect(await refusal(v.open(who, { token: TOKEN }))).toEqual(busy);
  expect(await refusal(v.evaluate({ view }))).toEqual(busy);
  expect(evaluated).toEqual([]);
});
