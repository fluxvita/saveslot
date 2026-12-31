// Sharing on the mock (12-artifacts/06-sharing): what is shared with whom by this account, what others
// share with it, and the routes of both. Server mode only. Fictional data.

import type {
  ArtifactEvaluation,
  ArtifactShare,
  ArtifactSharesResult,
  PublicLink,
  SharedEntry,
  SharedEvaluation,
  SharedOutcome,
  ShareGives,
} from "@fluxvita/saveslot-contract";
import { ARTIFACTS, type MockArtifact } from "./fixtures.ts";

/** As the mock answers (./handler.ts, which reads this file). */
interface Answer {
  readonly status: number;
  readonly body?: unknown;
}

const id16 = (c: string) => c.repeat(16);
const SPENDING = ARTIFACTS[0] as MockArtifact;

export const MOCK_SHARED = {
  shown: `sh_${id16("1")}`,
  notAvailable: `sh_${id16("2")}`,
  unread: `sh_${id16("3")}`,
} as const;
export const MOCK_PAUSED = `sh_${id16("7")}`;
export const MOCK_RESTORED = `sh_${id16("8")}`;
export const MOCK_NOT_OPENED = `sh_${id16("6")}`;

export interface MockSharing {
  /** Of the first Artifact, as the rest of its sharing; the others are shared with nobody. */
  shares: ArtifactShare[];
  /** Raised when the content changes: each `acceptance` is of one. */
  content: number;
  public?: PublicLink;
  /** How many times its link was reset; none: it has no link yet. */
  link?: number;
  shared: SharedEntry[];
  /** The name this account's user filled in. */
  userName?: string;
}

export const createMockSharing = (): MockSharing => ({
  content: 1,
  shares: [
    {
      share: MOCK_PAUSED,
      state: "paused",
      email: "sam@example.com",
      account: "Sam",
      added_at: "2026-12-10T10:00:00.000Z",
      acceptance: "resume-1",
      changes: {
        queries: [
          {
            name: "by_category",
            before: {
              sql: "SELECT category FROM ledger.expense WHERE amount < 100 GROUP BY category",
            },
            after: {
              sql: "SELECT category, sum(amount) AS total FROM ledger.expense GROUP BY category",
            },
          },
        ],
        params: [
          {
            name: "period",
            before: { kind: "date_range", default: "this_month", max_days: 31 },
            after: { kind: "date_range", default: "this_month", max_days: 90 },
          },
        ],
        columns_added: [{ query: "by_category", column: "total" }],
        columns_removed: [],
        tables: [{ table: "t1", name: "ledger.expense", changed: ["fields"] }],
        timezone: true,
      },
    },
    {
      share: MOCK_NOT_OPENED,
      state: "not_opened",
      email: "robin@example.com",
      added_at: "2026-12-13T10:00:00.000Z",
    },
    {
      share: MOCK_RESTORED,
      state: "restored",
      email: "kim@example.com",
      account: "Kim",
      added_at: "2026-12-01T10:00:00.000Z",
    },
  ],
  shared: [
    {
      share: MOCK_SHARED.shown,
      title: SPENDING.summary.title,
      from: "jo***@example.com",
      added_at: "2026-12-12T10:00:00.000Z",
    },
    {
      share: MOCK_SHARED.notAvailable,
      from: "jo***@example.com",
      added_at: "2026-12-11T10:00:00.000Z",
      available: false,
    },
    { share: MOCK_SHARED.unread, unavailable: true },
  ],
});

const errorOf = (status: number, code: string, more: Record<string, unknown> = {}): Answer => ({
  status,
  body: { error: { code, message: code, ...more } },
});

/** What the page of the first Artifact shows: every column of its queries. */
const GIVES: ShareGives = {
  columns: Object.fromEntries(
    Object.entries(SPENDING.evaluation?.queries ?? {}).flatMap(([query, q]) =>
      q.status === "ok" ? [[query, q.columns.map((c) => c.name)]] : [],
    ),
  ),
  params: Object.keys(SPENDING.evaluation?.params ?? {}),
};

/** As another account gets it: only what is shown, and that there are marks but not how many. */
function toShared(
  share: string,
  from: string | undefined,
  e: ArtifactEvaluation,
): SharedEvaluation {
  const { queries: _, ...view } = SPENDING.spec;
  return {
    share,
    ...(from !== undefined ? { from } : {}),
    at: e.at,
    view,
    params: e.params,
    timezone: e.timezone ?? "UTC",
    etag: `shared-${e.etag}`,
    queries: Object.fromEntries(
      Object.entries(e.queries).map(([name, q]): [string, SharedOutcome] => {
        if (q.status !== "ok") return [name, { status: "failed" }];
        const { columns, rows, marks_summary } = q;
        return [
          name,
          { status: "ok", columns, rows, ...(marks_summary !== undefined ? { marked: true } : {}) },
        ];
      }),
    ),
    // When it was written, not that data changed since.
    blocks_meta: Object.fromEntries(
      Object.entries(e.blocks_meta ?? {}).map(([id, { written_at }]) => [id, { written_at }]),
    ),
  };
}

/** The answer of a route of sharing; undefined when `path` is of no such route. */
const AT = "2026-12-14T10:00:00.000Z";
const acceptanceOf = (content: number) => `accept-${content}`;
export const MOCK_ACCEPTANCE = acceptanceOf(1);
const linkOf = (n: number) => `https://viewer.example.com/s/#t=mock-${n}`;
const TENANT = `tn_${id16("1")}`;
const nameOf = ({ userName }: MockSharing) =>
  userName === undefined ? {} : { user_name: userName };

export function handleSharing(
  sharing: MockSharing,
  req: {
    readonly path: string;
    readonly method: string;
    readonly body: string;
    readonly etag: string | undefined;
    /** The session's verified address counts no more. */
    readonly addressExpired?: boolean | undefined;
  },
): Answer | undefined {
  const { path, method } = req;
  if (path === "/web/tenants" && method === "GET")
    return { status: 200, body: { tenants: [{ tenant: TENANT, own: true, ...nameOf(sharing) }] } };
  if (path === "/web/tenant" && method === "PATCH") {
    const { user_name } = JSON.parse(req.body) as { user_name: string | null };
    if (user_name === null) delete sharing.userName;
    else sharing.userName = user_name;
    return { status: 200, body: { tenant: TENANT, ...nameOf(sharing) } };
  }
  if (path === "/web/shared/open" && method === "POST" && req.addressExpired === true)
    return errorOf(404, "not_found", { reason: "share", verified_email_expired: true });
  if (path === "/web/shared" && method === "GET")
    return { status: 200, body: { shared: sharing.shared } };
  const evaluate = /^\/web\/shared\/([^/]+)\/evaluate$/.exec(path);
  if (evaluate !== null && method === "POST") {
    const x = sharing.shared.find((y) => y.share === evaluate[1]);
    if (x === undefined) return errorOf(404, "not_found", { reason: "share" });
    if (x.unavailable) return errorOf(503, "unavailable", { retry_after: 1 });
    if (x.available === false) return { status: 200, body: { share: x.share, available: false } };
    if (SPENDING.evaluation === undefined) return errorOf(500, "internal");
    const e = toShared(x.share, x.from, SPENDING.evaluation);
    return {
      status: 200,
      body: req.etag === e.etag ? { not_modified: true, etag: e.etag } : e,
    };
  }

  const own = /^\/web\/artifacts\/([^/]+)\/(shares|link|public)(?:\/([^/]+))?$/.exec(path);
  if (own === null) return undefined;
  const [, id, what, tail] = own;
  const artifact = ARTIFACTS.find((x) => x.summary.id === id);
  if (artifact === undefined) return errorOf(404, "not_found", { reason: "artifact" });
  const mine = artifact === SPENDING;
  const route = `${method} ${what}${tail === undefined ? "" : what === "shares" && tail !== "preview" ? "/one" : `/${tail}`}`;
  if (route === "GET shares") {
    const body: ArtifactSharesResult = {
      access: mine && sharing.public !== undefined ? "anyone" : "added",
      ...(mine && sharing.link !== undefined ? { link: linkOf(sharing.link) } : {}),
      ...(mine && sharing.public !== undefined ? { public: sharing.public } : {}),
      shares: mine ? sharing.shares : [],
      invitations: [],
      can_add: true,
      ...(req.addressExpired === true
        ? { verified_email_expired: true as const }
        : { shown_as: "al***@example.com" }),
      ...(mine
        ? { gives: GIVES, acceptance: acceptanceOf(sharing.content) }
        : { blocked: "share_unavailable" }),
    };
    return { status: 200, body };
  }
  if (!mine) return errorOf(400, "invalid_argument", { reason: "share_unavailable" });
  if (route === "POST shares/preview") {
    if (SPENDING.evaluation === undefined) return errorOf(500, "internal");
    const { share: _s, etag: _e, ...body } = toShared("", "al***@example.com", SPENDING.evaluation);
    return { status: 200, body };
  }
  if (route === "POST link") {
    sharing.link ??= 0;
    return { status: 200, body: { link: linkOf(sharing.link) } };
  }
  if (route === "POST link/reset") {
    sharing.link = (sharing.link ?? 0) + 1;
    return { status: 200, body: { link: linkOf(sharing.link) } };
  }
  /** What was sent is not of the content there is. */
  const outdated = (sent: string | undefined, now = acceptanceOf(sharing.content)) =>
    sent === now ? undefined : errorOf(409, "confirmation_mismatch", { reason: "changed" });
  if (route === "POST public") {
    const refused = outdated((JSON.parse(req.body) as { acceptance?: string }).acceptance);
    if (refused !== undefined) return refused;
    sharing.public = { share: `sh_${id16("5")}`, state: "active", published_at: AT };
    return { status: 200, body: sharing.public };
  }
  if (route === "DELETE public") {
    delete sharing.public;
    return { status: 200, body: { unpublished: true } };
  }
  if (route === "POST shares") {
    const o = JSON.parse(req.body) as {
      email?: string;
      share?: string;
      acceptance?: string;
    };
    const was = sharing.shares.find((x) => x.share === o.share || x.email === o.email);
    if (o.share !== undefined && was === undefined)
      return errorOf(404, "not_found", { reason: "share" });
    if (o.email !== undefined && !/^[^@\s]+@[^@\s]+$/.test(o.email))
      return errorOf(400, "invalid_argument", { reason: "malformed", param: "email" });
    const refused = outdated(o.acceptance, o.share === undefined ? undefined : was?.acceptance);
    if (refused !== undefined) return refused;
    // Added again, one that is there stays as it is.
    if (o.share === undefined && was?.state === "paused") return { status: 200, body: was };
    const made: ArtifactShare = {
      share: was?.share ?? `sh_${id16("9")}`,
      state: was?.account === undefined ? "not_opened" : "active",
      ...(o.email !== undefined || was?.email !== undefined
        ? { email: (o.email ?? was?.email) as string }
        : {}),
      ...(was?.account !== undefined ? { account: was.account } : {}),
      added_at: AT,
    };
    sharing.shares =
      was === undefined
        ? [...sharing.shares, made]
        : sharing.shares.map((x) => (x === was ? made : x));
    return { status: 200, body: made };
  }
  if (route === "DELETE shares/one") {
    if (!sharing.shares.some((x) => x.share === tail))
      return errorOf(404, "not_found", { reason: "share" });
    sharing.shares = sharing.shares.filter((x) => x.share !== tail);
    const open = sharing.public?.state === "active";
    return {
      status: 200,
      body: { withdrawn: true, share: tail, ...(open ? { still_public: true } : {}) },
    };
  }
  return errorOf(405, "method_not_allowed");
}
