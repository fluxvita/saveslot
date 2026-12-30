// Sharing on the mock (12-artifacts/06-sharing): what is shared with whom by this account, what others
// share with it, and the routes of both. Server mode only. Fictional data.

import type {
  ArtifactEvaluation,
  ArtifactInvitation,
  ArtifactShare,
  ArtifactSharesResult,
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
export const MOCK_INVITATION = `in_${id16("1")}`;
export const MOCK_PAUSED = `sh_${id16("7")}`;
export const MOCK_RESTORED = `sh_${id16("8")}`;

export interface MockSharing {
  /** Of the first Artifact; the others are shared with nobody. */
  invitations: ArtifactInvitation[];
  shares: ArtifactShare[];
  shared: SharedEntry[];
  /** The name this account's user filled in. */
  userName?: string;
}

export const createMockSharing = (): MockSharing => ({
  invitations: [
    {
      id: MOCK_INVITATION,
      artifact: SPENDING.summary.id,
      status: "accepted",
      created_at: "2026-12-13T10:00:00.000Z",
      expires_at: "2026-12-20T10:00:00.000Z",
      account: "Robin",
      acceptance: "accept-1",
      code: "K7M2QX",
    },
  ],
  shares: [
    {
      share: MOCK_PAUSED,
      state: "paused",
      account: "Sam",
      confirmed_at: "2026-12-10T10:00:00.000Z",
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
    { share: MOCK_RESTORED, state: "restored", account: "Kim" },
  ],
  shared: [
    {
      share: MOCK_SHARED.shown,
      title: SPENDING.summary.title,
      from: "Jordan",
      confirmed_at: "2026-12-12T10:00:00.000Z",
    },
    {
      share: MOCK_SHARED.notAvailable,
      from: "Jordan",
      confirmed_at: "2026-12-11T10:00:00.000Z",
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
  },
  ask: (kind: string, run: () => void) => Answer,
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

  const own = /^\/web\/artifacts\/([^/]+)\/shares(?:\/([^/]+))?$/.exec(path);
  if (own === null) return undefined;
  const artifact = ARTIFACTS.find((x) => x.summary.id === own[1]);
  if (artifact === undefined) return errorOf(404, "not_found", { reason: "artifact" });
  const mine = artifact === SPENDING;
  if (own[2] === undefined && method === "GET") {
    const body: ArtifactSharesResult = {
      access: "added",
      can_add: true,
      invitations: mine ? sharing.invitations : [],
      shares: mine ? sharing.shares : [],
      ...(mine ? { gives: GIVES } : { blocked: "share_unavailable" }),
    };
    return { status: 200, body };
  }
  // The service takes no body here, and refuses one.
  if (own[2] === undefined && method === "POST" && req.body !== "")
    return errorOf(400, "invalid_argument", { param: "body" });
  if (own[2] === undefined && method === "POST")
    return ask("artifact.share_invite", () => {
      sharing.invitations.push({
        id: `in_${id16("2")}`,
        artifact: artifact.summary.id,
        status: "waiting",
        created_at: "2026-12-14T10:00:00.000Z",
        expires_at: "2026-12-21T10:00:00.000Z",
      });
    });
  if (own[2] === "confirm" && method === "POST") {
    const o = JSON.parse(req.body) as { invitation?: string; share?: string };
    return ask("artifact.share_confirm", () => {
      const from = sharing.invitations.find((x) => x.id === o.invitation);
      const share = o.share ?? `sh_${id16("9")}`;
      const account = from?.account ?? sharing.shares.find((x) => x.share === share)?.account;
      sharing.invitations = sharing.invitations.filter((x) => x !== from);
      sharing.shares = [
        ...sharing.shares.filter((x) => x.share !== share),
        {
          share,
          state: "active",
          ...(account !== undefined ? { account } : {}),
          confirmed_at: "2026-12-14T10:00:00.000Z",
        },
      ];
    });
  }
  if (own[2] !== undefined && method === "DELETE") {
    const id = own[2];
    const there =
      sharing.invitations.some((x) => x.id === id) || sharing.shares.some((x) => x.share === id);
    if (!there) return errorOf(404, "not_found", { reason: "share" });
    sharing.invitations = sharing.invitations.filter((x) => x.id !== id);
    sharing.shares = sharing.shares.filter((x) => x.share !== id);
    return {
      status: 200,
      body: { withdrawn: true, ...(id.startsWith("sh_") ? { share: id } : { invitation: id }) },
    };
  }
  return errorOf(405, "method_not_allowed");
}
