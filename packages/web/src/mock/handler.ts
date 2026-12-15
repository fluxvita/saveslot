// A mock of the service's /web/… for working on the pages before the service serves them
// (README.md, "Run it"). Pure by default for unit tests; when `scenario.store` is attached
// (dev server), mutations update an in-memory copy so layout editing, restore, delete, logout,
// and parameter switching can be exercised interactively end-to-end.

import { applyPatch, presetRange, validateSpec } from "@fluxvita/saveslot-artifact";
import type {
  ArtifactDeleteResult,
  ArtifactEvaluateResult,
  ArtifactEvaluation,
  ArtifactGetResult,
  ArtifactHealthResult,
  ArtifactListResult,
  ArtifactRevisionEntry,
  ArtifactWriteResult,
  DateRangePreset,
  DateStr,
} from "@fluxvita/saveslot-contract";
import type { WebErrorBody, WebSession } from "../session.ts";
import { challengeOf } from "../signin.ts";
import { ARTIFACTS, type MockArtifact, REVISION_ACTOR, USER } from "./fixtures.ts";

interface MockRevisionRecord {
  readonly entry: ArtifactRevisionEntry;
  readonly spec: ArtifactGetResult["spec"];
}

interface MutableMockArtifact {
  summary: MockArtifact["summary"];
  spec: ArtifactGetResult["spec"];
  evaluation?: ArtifactEvaluation | undefined;
  problems?: MockArtifact["problems"] | undefined;
  revisions: MockRevisionRecord[];
}

export interface MockStore {
  artifacts: MutableMockArtifact[];
  signedOut: boolean;
}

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
  /** Optional interactive store used by the Vite dev server. */
  store?: MockStore;
}

const STATES = ["ok", "unauthenticated", "csrf_once", "code_used"] as const;

export function createMockStore(): MockStore {
  return {
    signedOut: false,
    artifacts: ARTIFACTS.map((a) => ({
      summary: structuredClone(a.summary),
      spec: structuredClone(a.spec),
      ...(a.evaluation !== undefined ? { evaluation: structuredClone(a.evaluation) } : {}),
      ...(a.problems !== undefined ? { problems: structuredClone(a.problems) } : {}),
      revisions: Array.from({ length: a.summary.rev }, (_, i) => {
        const rev = a.summary.rev - i;
        return {
          entry: {
            rev,
            rev_token: `${rev}.0`,
            at: a.summary.updated_at,
            actor: REVISION_ACTOR,
            // Rev 1 on multi-revision items illustrates a revision whose query part differs.
            queries_same: a.summary.rev <= 1 || rev > 1,
          },
          spec: structuredClone(a.spec),
        };
      }),
    })),
  };
}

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
    if (scenario.store !== undefined) scenario.store.signedOut = false;
    return { status: 200, body: { session: s } };
  }
  // `{session, token?}`, the token in local mode only (README.md, "Settled, and what may change").
  scenario.signedIn = true;
  if (scenario.store !== undefined) scenario.store.signedOut = false;
  return { status: 200, body: { session: s, token: TOKEN } };
}

function deepJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => deepJsonEqual(v, b[i]));
  }
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    if (Array.isArray(b)) return false;
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const ka = Object.keys(ao);
    return (
      ka.length === Object.keys(bo).length &&
      ka.every((k) => Object.hasOwn(bo, k) && deepJsonEqual(ao[k], bo[k]))
    );
  }
  return false;
}

function specQueryPartChanged(
  current: ArtifactGetResult["spec"],
  next: Record<string, unknown>,
): boolean {
  return (
    !deepJsonEqual(current["queries"], next["queries"]) ||
    !deepJsonEqual(current["params"], next["params"])
  );
}

function touchesQueryOrParams(patch: unknown): boolean {
  if (!Array.isArray(patch)) return false;
  for (const op of patch) {
    if (typeof op !== "object" || op === null) continue;
    const p = (op as Record<string, unknown>)["path"];
    const f = (op as Record<string, unknown>)["from"];
    for (const ptr of [p, f]) {
      if (
        typeof ptr === "string" &&
        (ptr === "/queries" ||
          ptr.startsWith("/queries/") ||
          ptr === "/params" ||
          ptr.startsWith("/params/"))
      ) {
        return true;
      }
    }
  }
  return false;
}

function isDateStr(v: string): v is DateStr {
  return /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function evaluateWithParams(base: ArtifactEvaluation, rawBody: string): ArtifactEvaluation {
  let reqParams: Record<string, unknown> | undefined;
  try {
    const parsed = rawBody.trim() !== "" ? (JSON.parse(rawBody) as { params?: unknown }) : {};
    if (
      typeof parsed.params === "object" &&
      parsed.params !== null &&
      !Array.isArray(parsed.params)
    ) {
      reqParams = parsed.params as Record<string, unknown>;
    }
  } catch {
    reqParams = undefined;
  }

  const periodReq = reqParams?.["period"];
  if (typeof periodReq !== "object" || periodReq === null) return base;

  const pObj = periodReq as Record<string, unknown>;
  let from: DateStr = "2026-12-01";
  let to: DateStr = "2026-12-31";
  let preset: DateRangePreset | undefined;
  let tagSuffix = "";

  if (typeof pObj["preset"] === "string") {
    const p = pObj["preset"] as DateRangePreset;
    if (p === "this_month") return base;
    preset = p;
    const range = presetRange(p, "2026-12-14");
    if (isDateStr(range.from) && isDateStr(range.to)) {
      from = range.from;
      to = range.to;
    }
    tagSuffix = p;
  } else if (
    typeof pObj["from"] === "string" &&
    typeof pObj["to"] === "string" &&
    isDateStr(pObj["from"]) &&
    isDateStr(pObj["to"])
  ) {
    from = pObj["from"];
    to = pObj["to"];
    tagSuffix = `${from}_${to}`;
  } else {
    return base;
  }

  const scaled = structuredClone(base);
  scaled.etag = `${base.etag}-${tagSuffix}`;
  scaled.params["period"] = {
    kind: "date_range",
    ...(preset !== undefined ? { preset } : {}),
    from,
    to,
  };

  // Scale mock summary slightly so switching periods produces a clear visual update.
  const sumQ = scaled.queries["summary"];
  if (sumQ?.status === "ok" && sumQ.rows[0] !== undefined) {
    sumQ.rows[0] = preset === "last_month" ? [15, "2310.00", "154.00"] : [9, "1412.25", "156.92"];
  }
  return scaled;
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
  if (
    (scenario.state === "unauthenticated" && scenario.signedIn !== true) ||
    scenario.store?.signedOut === true
  ) {
    return unauthenticated(scenario.mode);
  }
  // Local mode: only the short-lived token a redemption gave, kept in the page's memory; a page
  // reloaded has none, and must be opened again with `saveslot open` (03-local-access §2 step 3).
  if (scenario.mode === "local" && req.headers["x-web-session"] !== TOKEN)
    return unauthenticated(scenario.mode);
  // A request with Authorization is refused on /web, always (02-sessions §3).
  if (req.headers["authorization"] !== undefined) return unauthenticated(scenario.mode);
  if (path === "/web/session" && method === "GET") {
    return { status: 200, body: session(scenario.mode) };
  }

  if (method !== "GET") {
    if (scenario.mode === "server" && req.headers["x-csrf-token"] !== CSRF)
      return error(403, "csrf_mismatch");
    if (scenario.state === "csrf_once" && scenario.csrfAnswered !== true) {
      scenario.csrfAnswered = true;
      return error(403, "csrf_mismatch");
    }
  }
  if (path === "/web/logout" && method === "POST") {
    scenario.signedIn = false;
    if (scenario.store !== undefined) scenario.store.signedOut = true;
    return { status: 200, body: {} };
  }

  const listSource: readonly (MockArtifact | MutableMockArtifact)[] =
    scenario.store !== undefined ? scenario.store.artifacts : ARTIFACTS;

  if (path === "/web/artifacts" && method === "GET") {
    const slot = url.searchParams.get("slot");
    const artifacts = listSource
      .filter((a) => slot === null || a.summary.slot === slot)
      .map((a) => a.summary);
    const body: ArtifactListResult = { artifacts, total: artifacts.length };
    return { status: 200, body };
  }

  const m = /^\/web\/artifacts\/([^/]+)(\/evaluate|\/health|\/restore)?$/.exec(path);
  if (m === null) return error(404, "not_found");
  const id = decodeURIComponent(m[1] ?? "");
  const foundIdx = listSource.findIndex((a) => a.summary.id === id);
  const found = foundIdx >= 0 ? listSource[foundIdx] : undefined;
  if (found === undefined) return error(404, "not_found", { reason: "artifact" });
  const tail = m[2];

  if (tail === undefined && method === "GET") {
    const evaluate = url.searchParams.get("evaluate") === "true";
    const revisions: ArtifactRevisionEntry[] =
      "revisions" in found
        ? found.revisions.map((r) => r.entry)
        : Array.from({ length: found.summary.rev }, (_, i) => {
            const rev = found.summary.rev - i;
            return {
              rev,
              rev_token: `${rev}.0`,
              at: found.summary.updated_at,
              actor: REVISION_ACTOR,
              queries_same: true,
            };
          });
    const body: ArtifactGetResult = {
      artifact: found.summary,
      spec: found.spec,
      revisions,
      total: revisions.length,
      ...(evaluate && found.evaluation !== undefined ? { evaluation: found.evaluation } : {}),
    };
    return { status: 200, body };
  }
  if (tail === "/evaluate" && method === "POST") {
    if (found.evaluation === undefined) return error(500, "internal");
    const evaluated = evaluateWithParams(found.evaluation, req.body);
    // The previous etag, and nothing changed: 200 with `not_modified`, not 304.
    const body: ArtifactEvaluateResult =
      req.headers["if-none-match"] === evaluated.etag
        ? { not_modified: true, etag: evaluated.etag }
        : evaluated;
    return { status: 200, body };
  }
  if (tail === "/health" && method === "GET") {
    const body: ArtifactHealthResult = {
      health: found.summary.health,
      ...(found.problems !== undefined ? { problems: found.problems } : {}),
    };
    return { status: 200, body };
  }

  let parsedBody: Record<string, unknown> = {};
  if (req.body.trim() !== "") {
    try {
      const raw: unknown = JSON.parse(req.body);
      if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
        parsedBody = raw as Record<string, unknown>;
      }
    } catch {
      parsedBody = {};
    }
  }

  const baseRev =
    method === "DELETE"
      ? (url.searchParams.get("base_rev") ?? undefined)
      : typeof parsedBody["base_rev"] === "string"
        ? parsedBody["base_rev"]
        : undefined;

  if (
    (tail === undefined && (method === "PATCH" || method === "DELETE")) ||
    (tail === "/restore" && method === "POST")
  ) {
    if (method === "PATCH") {
      if (touchesQueryOrParams(parsedBody["patch"])) {
        return error(400, "invalid_argument", { reason: "queries_need_agent" });
      }
      const nextSpecCandidate = parsedBody["spec"];
      if (
        typeof nextSpecCandidate === "object" &&
        nextSpecCandidate !== null &&
        !Array.isArray(nextSpecCandidate) &&
        specQueryPartChanged(found.spec, nextSpecCandidate as Record<string, unknown>)
      ) {
        return error(400, "invalid_argument", { reason: "queries_need_agent" });
      }
    }
    if (baseRev !== found.summary.rev_token) {
      return error(409, "artifact_outdated", {
        current_rev: found.summary.rev,
        current_rev_token: found.summary.rev_token,
      });
    }
    if (method === "DELETE") {
      const revCount = "revisions" in found ? found.revisions.length : found.summary.rev;
      if (scenario.store !== undefined) {
        scenario.store.artifacts.splice(foundIdx, 1);
      }
      const body: ArtifactDeleteResult = { artifact: found.summary, revisions: revCount };
      return { status: 200, body };
    }

    if (tail === "/restore" && method === "POST") {
      const toRev = typeof parsedBody["to_rev"] === "number" ? parsedBody["to_rev"] : 0;
      if ("revisions" in found) {
        const target = found.revisions.find((r) => r.entry.rev === toRev);
        if (target?.entry.queries_same === false) {
          return error(400, "invalid_argument", { reason: "queries_need_agent" });
        }
        const nextRev = found.summary.rev + 1;
        const nextToken = `${nextRev}.0`;
        const nextSpec = target !== undefined ? structuredClone(target.spec) : found.spec;
        const nextTitle =
          typeof nextSpec["title"] === "string" ? nextSpec["title"] : found.summary.title;
        found.spec = nextSpec;
        found.summary = {
          ...found.summary,
          title: nextTitle,
          rev: nextRev,
          rev_token: nextToken,
          updated_at: new Date().toISOString(),
          updated_by: USER,
        };
        found.revisions.unshift({
          entry: {
            rev: nextRev,
            rev_token: nextToken,
            at: found.summary.updated_at,
            actor: USER,
            note: `Restored from rev ${toRev}`,
            queries_same: true,
          },
          spec: structuredClone(nextSpec),
        });
        const body: ArtifactWriteResult = { artifact: found.summary, rev: nextRev };
        return { status: 200, body };
      }
      const rev = found.summary.rev + 1;
      const body: ArtifactWriteResult = {
        artifact: { ...found.summary, rev, rev_token: `${rev}.0` },
        rev,
      };
      return { status: 200, body };
    }

    // PATCH (supports both `patch` and whole-`spec` display-only updates)
    const hasPatch = Array.isArray(parsedBody["patch"]);
    const hasWholeSpec =
      typeof parsedBody["spec"] === "object" &&
      parsedBody["spec"] !== null &&
      !Array.isArray(parsedBody["spec"]);

    if (scenario.store !== undefined && "revisions" in found && (hasPatch || hasWholeSpec)) {
      let candidateSpec: unknown;
      if (hasPatch) {
        const patched = applyPatch(found.spec, parsedBody["patch"]);
        if (!patched.ok)
          return error(400, "validation_failed", { reason: "artifact", details: patched.details });
        candidateSpec = patched.value;
      } else {
        candidateSpec = structuredClone(parsedBody["spec"]);
      }
      const checked = validateSpec(candidateSpec);
      if (!checked.ok)
        return error(400, "validation_failed", { reason: "artifact", details: checked.details });
      const nextSpec = candidateSpec as ArtifactGetResult["spec"];
      const nextRev = found.summary.rev + 1;
      const nextToken = `${nextRev}.0`;
      const nextTitle =
        typeof nextSpec["title"] === "string" ? nextSpec["title"] : found.summary.title;
      const note = typeof parsedBody["note"] === "string" ? parsedBody["note"] : undefined;
      found.spec = nextSpec;
      found.summary = {
        ...found.summary,
        title: nextTitle,
        rev: nextRev,
        rev_token: nextToken,
        updated_at: new Date().toISOString(),
        updated_by: USER,
      };
      found.revisions.unshift({
        entry: {
          rev: nextRev,
          rev_token: nextToken,
          at: found.summary.updated_at,
          actor: USER,
          ...(note !== undefined ? { note } : {}),
          queries_same: true,
        },
        spec: structuredClone(nextSpec),
      });
      const body: ArtifactWriteResult = { artifact: found.summary, rev: nextRev };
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
