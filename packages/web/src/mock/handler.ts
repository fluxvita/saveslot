// A mock of the service's /web/… for working on the pages before the service serves them
// (README.md, "Run it"). Pure: a request in, an answer out; vite.config.ts serves it on the dev
// server. It answers as docs/spec/13-web-viewer/02-sessions.md §3, §5 and 05-surfaces §14
// «Endpoints» say, from the fixtures in ./fixtures.ts, and keeps no state between requests other
// than what a scenario needs.

import type {
  ArtifactDeleteResult,
  ArtifactEvaluateResult,
  ArtifactGetResult,
  ArtifactHealthResult,
  ArtifactListResult,
  ArtifactWriteResult,
} from "@fluxvita/saveslot-contract";
import type { WebErrorBody, WebSession } from "../session.ts";
import { challengeOf } from "../signin.ts";
import { ARTIFACTS, REVISION_ACTOR, USER } from "./fixtures.ts";

/**
 * What the mock plays: the mode, and one state the pages must handle.
 * - `ok`: a session, the Artifacts answering;
 * - `unauthenticated`: no session (401; in server mode with `login`);
 * - `csrf_once`: the first non-GET request answers `csrf_mismatch`, the next goes through;
 * - `code_used`: redeeming a one-time code answers `code_used`.
 */
export interface MockScenario {
  readonly mode: "local" | "server";
  readonly state: "ok" | "unauthenticated" | "csrf_once" | "code_used";
  /** For `csrf_once`: whether the mismatch was answered already. */
  csrfAnswered?: boolean;
  /** Server mode: the codes the login entry issued, each with its `code_challenge`, and used ones. */
  codes?: Map<string, { challenge: string; used: boolean }>;
  /** Whether a session was obtained (`unauthenticated` until one is, in server mode). */
  signedIn?: boolean;
}

const STATES = ["ok", "unauthenticated", "csrf_once", "code_used"] as const;

/** The scenario from `SAVESLOT_WEB_MOCK`: words separated by commas, a mode and a state. */
export function scenarioFrom(text: string | undefined): MockScenario {
  const words = (text ?? "")
    .split(",")
    .map((w) => w.trim())
    .filter((w) => w !== "");
  const mode = words.includes("server") ? "server" : "local";
  const state = STATES.find((s) => words.includes(s)) ?? "ok";
  return { mode, state };
}

export interface MockRequest {
  readonly method: string;
  /** The path with its query. */
  readonly url: string;
  /** Lower-case names. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface MockAnswer {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

const CSRF = "mock-csrf-token";
const TOKEN = "mock-local-token";
const EXPIRES = "2026-12-14T20:00:00.000Z";

const session = (mode: MockScenario["mode"]): WebSession => ({
  user: { id: USER.id, name: USER.name },
  mode,
  expires_at: EXPIRES,
  ...(mode === "server" ? { csrf: CSRF } : {}),
  features: [],
});

const error = (status: number, code: string, more: Record<string, unknown> = {}): MockAnswer => {
  const body: WebErrorBody = { error: { code, message: code, ...more } };
  return { status, body };
};

const unauthenticated = (mode: MockScenario["mode"]): MockAnswer => ({
  status: 401,
  body: {
    error: { code: "unauthenticated", message: "no web session" },
    ...(mode === "server" ? { login: "/oauth/web" } : {}),
  } satisfies WebErrorBody,
});

const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/**
 * A code's redemption (02-sessions §2.1 step 3, 03-local-access §2). Server mode as the service
 * plays it: the code must be one the login entry issued, not used yet, and the verifier the one
 * whose digest it was issued with; used once, whatever the outcome.
 */
async function redeem(scenario: MockScenario, req: MockRequest): Promise<MockAnswer> {
  if (scenario.state === "code_used") return error(400, "code_used");
  let given: { code?: unknown; code_verifier?: unknown };
  try {
    given = JSON.parse(req.body) as typeof given;
  } catch {
    return error(400, "invalid_argument", { reason: "malformed", param: "" });
  }
  const s = session(scenario.mode);
  if (scenario.mode === "server") {
    const issued = typeof given.code === "string" ? scenario.codes?.get(given.code) : undefined;
    if (issued === undefined) return error(400, "code_invalid", { reason: "unknown" });
    if (issued.used) return error(400, "code_used");
    issued.used = true;
    if (
      typeof given.code_verifier !== "string" ||
      (await challengeOf(given.code_verifier)) !== issued.challenge
    )
      return error(400, "code_invalid", { reason: "verifier_mismatch" });
    scenario.signedIn = true;
    return { status: 200, body: { session: s } };
  }
  // `{session, token?}`, the token in local mode only (README.md, "Settled, and what may change").
  scenario.signedIn = true;
  return { status: 200, body: { session: s, token: TOKEN } };
}

/** The answer of the mock to one request. */
export async function handleMock(scenario: MockScenario, req: MockRequest): Promise<MockAnswer> {
  const url = new URL(req.url, "http://viewer.invalid");
  const path = url.pathname;
  const method = req.method.toUpperCase();

  // The service origin's login entry, played on the dev server (02-sessions §2.1 step 2): a code
  // bound to the `code_challenge`, and back to the viewer with it.
  if (path === "/oauth/web" && method === "GET") {
    const challenge = url.searchParams.get("code_challenge") ?? "";
    if (!CHALLENGE.test(challenge))
      return error(400, "invalid_argument", { reason: "malformed", param: "code_challenge" });
    scenario.codes ??= new Map();
    const code = `mock-code-${scenario.codes.size + 1}`;
    scenario.codes.set(code, { challenge, used: false });
    return { status: 302, headers: { location: `/#code=${code}` } };
  }
  if (path === "/web/session" && method === "POST") return redeem(scenario, req);
  if (scenario.state === "unauthenticated" && scenario.signedIn !== true)
    return unauthenticated(scenario.mode);
  // Local mode: only the short-lived token a redemption gave, kept in the page's memory; a page
  // reloaded has none, and must be opened again with `saveslot open` (03-local-access §2 step 3).
  if (scenario.mode === "local" && req.headers["x-web-session"] !== TOKEN)
    return unauthenticated(scenario.mode);
  // A request with Authorization is refused on /web, always (02-sessions §3).
  if (req.headers["authorization"] !== undefined) return unauthenticated(scenario.mode);
  if (path === "/web/session" && method === "GET")
    return { status: 200, body: session(scenario.mode) };

  if (method !== "GET") {
    if (scenario.mode === "server" && req.headers["x-csrf-token"] !== CSRF)
      return error(403, "csrf_mismatch");
    if (scenario.state === "csrf_once" && scenario.csrfAnswered !== true) {
      scenario.csrfAnswered = true;
      return error(403, "csrf_mismatch");
    }
  }
  if (path === "/web/logout" && method === "POST") return { status: 200, body: {} };

  if (path === "/web/artifacts" && method === "GET") {
    const slot = url.searchParams.get("slot");
    const artifacts = ARTIFACTS.filter((a) => slot === null || a.summary.slot === slot).map(
      (a) => a.summary,
    );
    const body: ArtifactListResult = { artifacts, total: artifacts.length };
    return { status: 200, body };
  }

  const m = /^\/web\/artifacts\/([^/]+)(\/evaluate|\/health|\/restore)?$/.exec(path);
  if (m === null) return error(404, "not_found");
  const id = decodeURIComponent(m[1] ?? "");
  const found = ARTIFACTS.find((a) => a.summary.id === id);
  if (found === undefined) return error(404, "not_found", { reason: "artifact" });
  const tail = m[2];

  if (tail === undefined && method === "GET") {
    const evaluate = url.searchParams.get("evaluate") === "true";
    const body: ArtifactGetResult = {
      artifact: found.summary,
      spec: found.spec,
      revisions: Array.from({ length: found.summary.rev }, (_, i) => {
        const rev = found.summary.rev - i;
        return {
          rev,
          rev_token: `${rev}.0`,
          at: found.summary.updated_at,
          actor: REVISION_ACTOR,
          queries_same: true,
        };
      }),
      total: found.summary.rev,
      ...(evaluate && found.evaluation !== undefined ? { evaluation: found.evaluation } : {}),
    };
    return { status: 200, body };
  }
  if (tail === "/evaluate" && method === "POST") {
    if (found.evaluation === undefined) return error(500, "internal");
    // The previous etag, and nothing changed: 200 with `not_modified`, not 304.
    const body: ArtifactEvaluateResult =
      req.headers["if-none-match"] === found.evaluation.etag
        ? { not_modified: true, etag: found.evaluation.etag }
        : found.evaluation;
    return { status: 200, body };
  }
  if (tail === "/health" && method === "GET") {
    const body: ArtifactHealthResult = {
      health: found.summary.health,
      ...(found.problems !== undefined ? { problems: found.problems } : {}),
    };
    return { status: 200, body };
  }
  const baseRev = (): string | undefined => {
    if (method === "DELETE") return url.searchParams.get("base_rev") ?? undefined;
    try {
      const b = JSON.parse(req.body) as { base_rev?: unknown };
      return typeof b.base_rev === "string" ? b.base_rev : undefined;
    } catch {
      return undefined;
    }
  };
  if (
    (tail === undefined && (method === "PATCH" || method === "DELETE")) ||
    (tail === "/restore" && method === "POST")
  ) {
    if (baseRev() !== found.summary.rev_token)
      return error(409, "artifact_outdated", {
        current_rev: found.summary.rev,
        current_rev_token: found.summary.rev_token,
      });
    if (method === "DELETE") {
      const body: ArtifactDeleteResult = { artifact: found.summary, revisions: found.summary.rev };
      return { status: 200, body };
    }
    const rev = found.summary.rev + 1;
    const body: ArtifactWriteResult = {
      artifact: { ...found.summary, rev, rev_token: `${rev}.0` },
      rev,
    };
    return { status: 200, body };
  }
  return error(404, "not_found");
}
