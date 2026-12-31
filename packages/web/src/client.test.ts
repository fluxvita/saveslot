// The viewer's client (./client.ts) against the mock of /web/… (./mock/handler.ts), used as its
// `fetch`: the headers each mode sends, the CSRF retry, the errors, and the routes of the Artifact
// operations. The mock's fixtures are checked to be Specs the service would accept.

import { validateSpec } from "@fluxvita/saveslot-artifact";
import { editsAgainst } from "@fluxvita/saveslot-ui/version";
import { describe, expect, it } from "vitest";
import { codeIn } from "./boot.ts";
import { WebClient, WebError } from "./client.ts";
import {
  MOCK_LEDGER_SLOT_ID,
  MOCK_PENDING_1_ID,
  MOCK_PENDING_2_ID,
  MOCK_PENDING_4_ID,
  MOCK_PENDING_5_ID,
  MOCK_PENDING_6_ID,
  MOCK_PENDING_7_ID,
  MOCK_PENDING_8_ID,
  MOCK_PENDING_10_ID,
  MOCK_SOURCE_BULK_ID,
  MOCK_SOURCE_FLAGGED_ID,
  MOCK_SOURCE_PENDING_DEL_ID,
  MOCK_SOURCE_PREMISE_ID,
  MOCK_SOURCE_RECEIPT_ID,
  MOCK_SOURCE_REMOVED_ID,
  MOCK_TABLE_EXPENSES_ID,
} from "./mock/browsing-fixtures.ts";
import { ARTIFACTS } from "./mock/fixtures.ts";
import {
  createMockStore,
  handleMock,
  MOCK_SERVICE_VERSION,
  type MockRequest,
  type MockScenario,
  scenarioFrom,
} from "./mock/handler.ts";
import { extractPreviewOutdated, extractPreviewRefused } from "./pending-helpers.ts";
import { challengeOf, newVerifier } from "./signin.ts";

/** A `fetch` answering from the mock, and the requests it saw. */
function mockFetch(scenario: MockScenario) {
  const seen: MockRequest[] = [];
  const f: typeof fetch = async (input, init) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>))
      headers[k.toLowerCase()] = v;
    const req: MockRequest = {
      method: init?.method ?? "GET",
      url: String(input),
      headers,
      body: typeof init?.body === "string" ? init.body : "",
    };
    seen.push(req);
    const a = await handleMock(scenario, req);
    return new Response(a.body === undefined ? null : JSON.stringify(a.body), {
      status: a.status,
      headers: { "content-type": "application/json", ...a.headers },
    });
  };
  return { fetch: f, seen };
}

const SPENDING = `ar_${"A".repeat(16)}`;

describe("scenarioFrom", () => {
  it("takes a mode and a state from the words given; local and ok by default", () => {
    expect(scenarioFrom(undefined)).toEqual({ mode: "local", state: "ok" });
    expect(scenarioFrom("server, csrf_once")).toEqual({ mode: "server", state: "csrf_once" });
    expect(scenarioFrom("unauthenticated")).toEqual({ mode: "local", state: "unauthenticated" });
  });
});

describe("WebClient, local mode", () => {
  it("redeems the code once, then sends the short-lived token in X-Web-Session, never a CSRF token", async () => {
    const m = mockFetch(scenarioFrom("local"));
    const c = new WebClient({ fetch: m.fetch });
    const s = await c.redeem("one-time");
    expect(s).toMatchObject({ mode: "local", features: [], version: MOCK_SERVICE_VERSION });
    // The mock is a service the components edit against, so its layout editor is usable.
    expect(editsAgainst(MOCK_SERVICE_VERSION)).toBe(true);
    expect(s).not.toHaveProperty("token");
    expect(c.session).toEqual(s);
    await c.listArtifacts();
    await c.evaluateArtifact(SPENDING);
    expect(m.seen[0]).toMatchObject({ method: "POST", url: "/web/session" });
    expect(JSON.parse(m.seen[0]?.body ?? "")).toEqual({ code: "one-time" });
    for (const r of m.seen.slice(1)) {
      expect(r.headers["x-web-session"]).toBe("mock-local-token");
      expect(r.headers["x-csrf-token"]).toBeUndefined();
      expect(r.headers["authorization"]).toBeUndefined();
    }
  });

  it("a code already used: code_used, and nothing retried", async () => {
    const m = mockFetch(scenarioFrom("local,code_used"));
    const c = new WebClient({ fetch: m.fetch });
    const e = await c.redeem("one-time").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(WebError);
    expect(e).toMatchObject({ status: 400, code: "code_used" });
    expect(m.seen).toHaveLength(1);
  });

  it("no session: 401 without a login address", async () => {
    const c = new WebClient({ fetch: mockFetch(scenarioFrom("unauthenticated")).fetch });
    const e = await c.readSession().catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 401, code: "unauthenticated", login: undefined });
  });
});

describe("WebClient, server mode", () => {
  /** A code the mock's login entry issued for `verifier`'s digest (02-sessions §2.1 steps 1–2). */
  const issue = async (scenario: MockScenario, verifier: string) => {
    const a = await handleMock(scenario, {
      method: "GET",
      url: `/oauth/web?code_challenge=${await challengeOf(verifier)}`,
      headers: {},
      body: "",
    });
    expect(a.status).toBe(302);
    return codeIn((a.headers?.["location"] ?? "").split("#")[1] ?? "") as string;
  };

  it("redeems a code with its verifier, answered with the session and no token, and sends none after", async () => {
    const scenario = scenarioFrom("server");
    const m = mockFetch(scenario);
    const c = new WebClient({ fetch: m.fetch });
    const verifier = newVerifier();
    const code = await issue(scenario, verifier);
    const s = await c.redeem(code, verifier);
    expect(s).toMatchObject({ mode: "server", csrf: "mock-csrf-token" });
    expect(JSON.parse(m.seen[0]?.body ?? "")).toEqual({ code, code_verifier: verifier });
    await c.listArtifacts();
    expect(m.seen[1]?.headers["x-web-session"]).toBeUndefined();
  });

  it("a code redeemed without its verifier, or with another: verifier_mismatch; the same code again: code_used", async () => {
    const scenario = scenarioFrom("server,unauthenticated");
    const c = new WebClient({ fetch: mockFetch(scenario).fetch });
    const verifier = newVerifier();
    for (const given of [undefined, newVerifier()]) {
      const code = await issue(scenario, verifier);
      const e = await c.redeem(code, given).catch((x: unknown) => x);
      expect(e).toMatchObject({ status: 400, code: "code_invalid", reason: "verifier_mismatch" });
    }
    const code = await issue(scenario, verifier);
    await c.redeem(code, verifier);
    expect(await c.redeem(code, verifier).catch((x: unknown) => x)).toMatchObject({
      status: 400,
      code: "code_used",
    });
  });

  it("a redemption answered csrf_mismatch is not sent again (a code is redeemed once)", async () => {
    let sent = 0;
    const c = new WebClient({
      fetch: async () => {
        sent++;
        return new Response(JSON.stringify({ error: { code: "csrf_mismatch" } }), { status: 403 });
      },
    });
    const e = await c.redeem("one-time", "verifier").catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 403, code: "csrf_mismatch" });
    expect(sent).toBe(1);
  });

  it("sends the session's CSRF token with every request, but the reading of the session", async () => {
    const m = mockFetch(scenarioFrom("server"));
    const c = new WebClient({ fetch: m.fetch });
    await c.readSession();
    await c.getArtifact(SPENDING);
    await c.evaluateArtifact(SPENDING);
    expect(m.seen.map((r) => [r.method, r.headers["x-csrf-token"]])).toEqual([
      ["GET", undefined],
      ["GET", "mock-csrf-token"],
      ["POST", "mock-csrf-token"],
    ]);
  });

  it("csrf_mismatch: reads the session again and sends the request once more, once", async () => {
    const m = mockFetch(scenarioFrom("server,csrf_once"));
    const c = new WebClient({ fetch: m.fetch });
    await c.readSession();
    const r = await c.evaluateArtifact(SPENDING);
    expect(r).toMatchObject({ etag: "e-spending-1" });
    expect(m.seen.map((x) => `${x.method} ${x.url}`)).toEqual([
      "GET /web/session",
      `POST /web/artifacts/${SPENDING}/evaluate`,
      "GET /web/session",
      `POST /web/artifacts/${SPENDING}/evaluate`,
    ]);
  });

  /** A service whose session is replaced by the next of `sessions` when a request is answered 401. */
  const replacing = (sessions: readonly string[], refuseLast = false) => {
    let at = 0;
    const sent: string[] = [];
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const c = new WebClient({
      fetch: async (input, init) => {
        const csrf = sessions[at];
        if (String(input) === "/web/session")
          return json(200, { mode: "server", csrf, login: "/oauth/web", user: { id: "us_1" } });
        const headers = (init?.headers ?? {}) as Record<string, string>;
        sent.push(headers["x-csrf-token"] ?? "");
        if (at === sessions.length - 1 && !refuseLast) return json(200, { artifacts: [] });
        at = Math.min(at + 1, sessions.length - 1);
        return json(401, { error: { code: "unauthenticated", message: "voided" } });
      },
    });
    return { c, sent };
  };

  it("a session replaced again while the request sent again waits: sent once more for each session, no sign-out", async () => {
    const { c, sent } = replacing(["one", "two", "three", "four"]);
    await c.readSession();
    await expect(c.listArtifacts()).resolves.toEqual({ artifacts: [] });
    expect(sent).toEqual(["one", "two", "three", "four"]);
  });

  it("refused again with the session it was sent again for: refused, not sent without end", async () => {
    const { c, sent } = replacing(["one", "two"], true);
    await c.readSession();
    await expect(c.listArtifacts()).rejects.toMatchObject({ status: 401 });
    expect(sent).toEqual(["one", "two"]);
    // The same one all along: once more, as it may have been replaced and read by another request.
    const same = replacing(["one"], true);
    await same.c.readSession();
    await expect(same.c.listArtifacts()).rejects.toMatchObject({ status: 401 });
    expect(same.sent).toEqual(["one", "one"]);
  });

  it("no session: 401 with the login address", async () => {
    const c = new WebClient({ fetch: mockFetch(scenarioFrom("server,unauthenticated")).fetch });
    const e = await c.readSession().catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 401, login: "/oauth/web" });
  });
});

describe("answers that are not the service's JSON", () => {
  it("the 421's plain text, and a proxy's HTML page: a WebError with the status and no body", async () => {
    const answer = (status: number, text: string, type: string) =>
      new WebClient({
        fetch: async () => new Response(text, { status, headers: { "content-type": type } }),
      });
    const misdirected = await answer(421, "Misdirected Request", "text/plain")
      .readSession()
      .catch((x: unknown) => x);
    expect(misdirected).toBeInstanceOf(WebError);
    expect(misdirected).toMatchObject({ status: 421, code: "misdirected", body: undefined });
    const proxy = await answer(502, "<html><body>Bad gateway</body></html>", "text/html")
      .listArtifacts()
      .catch((x: unknown) => x);
    expect(proxy).toMatchObject({ status: 502, code: "http_error", body: undefined });
  });

  it("JSON that is not the service's error body (a gateway's): a WebError with the status and no body", async () => {
    for (const text of [
      '{"message":"Bad Gateway"}',
      "[1]",
      '"down"',
      '{"error":"down"}',
      '{"error":{"code":5}}',
    ]) {
      const c = new WebClient({
        fetch: async () =>
          new Response(text, { status: 502, headers: { "content-type": "application/json" } }),
      });
      const e = await c.listArtifacts().catch((x: unknown) => x);
      expect(e, text).toBeInstanceOf(WebError);
      expect(e, text).toMatchObject({ status: 502, code: "http_error", body: undefined });
    }
  });
});

describe("the Artifact operations through the client and the mock", () => {
  it("list, get with its evaluation, evaluate again with the etag, health, and the writes", async () => {
    const c = new WebClient({ fetch: mockFetch(scenarioFrom("server")).fetch });
    await c.readSession();
    const list = await c.listArtifacts();
    expect(list.artifacts.map((a) => a.health)).toEqual(["ok", "broken", "source_removed"]);
    const got = await c.getArtifact(SPENDING, { evaluate: true });
    expect(got.revisions[0]).toMatchObject({ rev: 3, rev_token: "3.0" });
    const etag = got.evaluation?.etag;
    expect(await c.evaluateArtifact(SPENDING, { ...(etag ? { etag } : {}) })).toEqual({
      not_modified: true,
      etag,
    });
    expect(await c.artifactHealth(`ar_${"B".repeat(16)}`)).toMatchObject({ health: "broken" });
    expect(
      await c.updateArtifact(SPENDING, {
        base_rev: "3.0",
        patch: [{ op: "replace", path: "/title", value: "December" }],
      }),
    ).toMatchObject({ rev: 4 });
    const outdated = await c
      .restoreArtifact(SPENDING, { base_rev: "2.0", to_rev: 1 })
      .catch((x: unknown) => x);
    expect(outdated).toMatchObject({ status: 409, code: "artifact_outdated" });
    expect(await c.deleteArtifact(SPENDING, "3.0")).toMatchObject({ revisions: 3 });
    const missing = await c.getArtifact(`ar_${"Z".repeat(16)}`).catch((x: unknown) => x);
    expect(missing).toMatchObject({ status: 404, code: "not_found", reason: "artifact" });
  });

  it("parses retryAfter from 429 rate_limited body or Retry-After header", async () => {
    const fromHeader = new WebClient({
      fetch: async () =>
        new Response(JSON.stringify({ error: { code: "rate_limited", reason: "min_interval" } }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "24" },
        }),
    });
    const e1 = await fromHeader.evaluateArtifact(SPENDING, { etag: "e1" }).catch((x: unknown) => x);
    expect(e1).toBeInstanceOf(WebError);
    expect(e1).toMatchObject({
      status: 429,
      code: "rate_limited",
      reason: "min_interval",
      retryAfter: 24,
    });

    const fromBody = new WebClient({
      fetch: async () =>
        new Response(
          JSON.stringify({
            error: { code: "rate_limited", reason: "min_interval", retry_after: 17 },
          }),
          { status: 429, headers: { "content-type": "application/json" } },
        ),
    });
    const e2 = await fromBody.evaluateArtifact(SPENDING, { etag: "e1" }).catch((x: unknown) => x);
    expect(e2).toMatchObject({ status: 429, code: "rate_limited", retryAfter: 17 });
  });

  it("supports display-only whole-Spec update and refuses query changes with queries_need_agent", async () => {
    const scenario = { ...scenarioFrom("server"), store: createMockStore() };
    const c = new WebClient({ fetch: mockFetch(scenario).fetch });
    await c.readSession();
    const got = await c.getArtifact(SPENDING);
    const updatedSpec = structuredClone(got.spec);
    updatedSpec["title"] = "Updated via whole spec";
    const ok = await c.updateArtifact(SPENDING, {
      base_rev: got.artifact.rev_token,
      spec: updatedSpec,
      note: "Bulk reorder",
    });
    expect(ok).toMatchObject({ rev: 4 });

    const badSpec = structuredClone(updatedSpec);
    badSpec["queries"] = { hacked: { sql: "SELECT 1" } };
    const refused = await c
      .updateArtifact(SPENDING, {
        base_rev: "4.0",
        spec: badSpec,
      })
      .catch((x: unknown) => x);
    expect(refused).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "queries_need_agent",
    });
  });

  it("every fixture's Spec is one the service accepts", () => {
    for (const a of ARTIFACTS) {
      const r = validateSpec(a.spec);
      expect(r.ok, `${a.summary.id}: ${JSON.stringify(r.ok ? [] : r.details)}`).toBe(true);
    }
  });
});

describe("the 0.6.0 browsing operations through the client and the mock", () => {
  it("reads slots with counts, table schema, table_id lookup, and value-free pending summaries", async () => {
    const m = mockFetch(scenarioFrom("server"));
    const c = new WebClient({ fetch: m.fetch });
    await c.readSession();

    const slotsRes = await c.listSlots({ counts: true, include_profiles: true });
    expect(slotsRes.slots.length).toBeGreaterThanOrEqual(2);
    const ledger = slotsRes.slots.find((s) => s.slot_id === MOCK_LEDGER_SLOT_ID);
    expect(ledger?.counts).toEqual({ rows: 254, pending: 2 });
    expect(ledger?.tables.some((t) => t.table_id === MOCK_TABLE_EXPENSES_ID)).toBe(true);

    const resolved = await c.resolveTableById(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID);
    expect(resolved?.table.table).toBe("expenses");

    // By the IDs of an address: the client asks by names, a slot's ID there being unknown_table.
    const opened = await c.getTableById(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID);
    expect([opened?.slot.slot, opened?.table.table]).toEqual(["ledger", "expenses"]);
    expect(await c.getTable(MOCK_LEDGER_SLOT_ID, "expenses").catch((e) => e.code)).toBe(
      "unknown_table",
    );

    const tableRes = await c.getTable("ledger", "expenses");
    expect(tableRes.tables[0]?.table_id).toBe(MOCK_TABLE_EXPENSES_ID);
    expect(tableRes.tables[0]?.fields.length).toBeGreaterThan(0);

    expect(await c.resolveTableById("sl_missing", MOCK_TABLE_EXPENSES_ID)).toBeUndefined();
    expect(await c.resolveTableById(MOCK_LEDGER_SLOT_ID, "t_missing")).toBeUndefined();

    const pendingRes = await c.listPending({ status: "open", summary: true });
    expect(pendingRes.items.length).toBeGreaterThan(0);
    for (const item of pendingRes.items) {
      expect(item.summary).toBeDefined();
      expect(item).not.toHaveProperty("values");
    }

    // Badge count call: limit=1 without summary still reports full total.
    const countOnly = await c.listPending({ status: "open", limit: 1 });
    expect(countOnly.items).toHaveLength(1);
    expect(countOnly.total).toBe(pendingRes.total);
    expect(countOnly.items[0]?.summary).toBeUndefined();
  });

  it("resolveTableById walks catalog cursor pages without requesting counts or profiles", async () => {
    let calls = 0;
    const seenUrls: string[] = [];
    const c = new WebClient({
      fetch: async (input) => {
        calls++;
        const raw = String(input);
        seenUrls.push(raw);
        const url = new URL(raw, "http://localhost");
        const cursor = url.searchParams.get("cursor");
        const body =
          cursor === null
            ? {
                level: "list",
                next_cursor: "page2",
                slots: [
                  {
                    slot: "ledger",
                    slot_id: MOCK_LEDGER_SLOT_ID,
                    sv: 1,
                    timezone: "UTC",
                    tables: [
                      {
                        table: "first",
                        table_id: "t_first",
                        kind: "base",
                        description: "",
                      },
                    ],
                  },
                ],
                caller: { actor: "u_1", kind: "user", scopes: ["saveslot.read"], slots: "all" },
              }
            : {
                level: "list",
                slots: [
                  {
                    slot: "ledger",
                    slot_id: MOCK_LEDGER_SLOT_ID,
                    sv: 1,
                    timezone: "UTC",
                    tables: [
                      {
                        table: "second",
                        table_id: "t_second",
                        kind: "base",
                        description: "",
                      },
                    ],
                  },
                ],
                caller: { actor: "u_1", kind: "user", scopes: ["saveslot.read"], slots: "all" },
              };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    const hit = await c.resolveTableById(MOCK_LEDGER_SLOT_ID, "t_second");
    expect(calls).toBe(2);
    expect(hit?.table.table).toBe("second");
    for (const seenUrl of seenUrls) {
      expect(seenUrl).not.toContain("counts=");
      expect(seenUrl).not.toContain("include_profiles=");
    }
  });

  it("resolveTableById propagates 403 insufficient_scope instead of turning it into undefined, and listArtifacts forwards AbortSignal", async () => {
    const client403 = new WebClient({
      fetch: async () =>
        new Response(
          JSON.stringify({
            error: { code: "insufficient_scope", message: "insufficient_scope" },
          }),
          { status: 403, headers: { "content-type": "application/json" } },
        ),
    });
    const err = await client403
      .resolveTableById(MOCK_LEDGER_SLOT_ID, "t_1")
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 403, code: "insufficient_scope" });

    let receivedSignal: AbortSignal | null | undefined;
    const clientSig = new WebClient({
      fetch: async (_input, init) => {
        receivedSignal = init?.signal;
        return new Response(JSON.stringify({ artifacts: [], total: 0 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    const controller = new AbortController();
    await clientSig.listArtifacts({ slot: MOCK_LEDGER_SLOT_ID, signal: controller.signal });
    expect(receivedSignal).toBe(controller.signal);
  });

  it("queries rows with where filters, order, cursor paging, row/entity lookup, history, sources, and activity", async () => {
    const m = mockFetch(scenarioFrom("server"));
    const c = new WebClient({ fetch: m.fetch });
    await c.readSession();

    // Cursor pagination (25 non-revoked expenses across 2 pages of 20).
    const page1 = await c.queryTable({ table: "ledger.expenses", limit: 20 });
    expect(page1.total).toBe(25);
    expect(page1.rows).toHaveLength(20);
    expect(page1.next_cursor).toBeDefined();
    const page2 = await c.queryTable({
      table: "ledger.expenses",
      limit: 20,
      ...(page1.next_cursor !== undefined ? { cursor: page1.next_cursor } : {}),
    });
    expect(page2.rows).toHaveLength(5);
    expect(page2.next_cursor).toBeUndefined();

    // Include revoked surfaces the 26th row.
    const withRevoked = await c.queryTable({
      table: "ledger.expenses",
      include_revoked: true,
      limit: 50,
    });
    expect(withRevoked.total).toBe(26);

    // Filter + sort.
    const filtered = await c.queryTable({
      table: "ledger.expenses",
      where: [{ field: "category", op: "=", value: "Groceries" }],
      order: [{ field: "amount", dir: "desc" }],
    });
    expect(filtered.rows.length).toBeGreaterThan(1);
    expect(filtered.rows.every((r) => r.values["category"] === "Groceries")).toBe(true);
    const firstAmt = Number(filtered.rows[0]?.values["amount"]);
    const lastAmt = Number(filtered.rows[filtered.rows.length - 1]?.values["amount"]);
    expect(firstAmt).toBeGreaterThanOrEqual(lastAmt);

    // Quantity filters require { value, unit }; bare strings must be rejected by the mock.
    const bareQtyScalar = await c
      .queryTable({
        table: "health.workouts",
        where: [{ field: "distance_km", op: ">=", value: "5.0" }],
      })
      .catch((x: unknown) => x);
    expect(bareQtyScalar).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "malformed",
    });

    const bareQtyIn = await c
      .queryTable({
        table: "health.workouts",
        where: [{ field: "distance_km", op: "in", value: ["8.1"] }],
      })
      .catch((x: unknown) => x);
    expect(bareQtyIn).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "malformed",
    });

    const validQtyScalar = await c.queryTable({
      table: "health.workouts",
      where: [{ field: "distance_km", op: ">=", value: { value: "5.0", unit: "km" } }],
    });
    expect(validQtyScalar.rows).toHaveLength(1);
    expect(validQtyScalar.rows[0]?.values["activity"]).toBe("Run");

    const validQtyIn = await c.queryTable({
      table: "health.workouts",
      where: [{ field: "distance_km", op: "in", value: [{ value: "8100", unit: "m" }] }],
    });
    expect(validQtyIn.rows).toHaveLength(1);

    const expiredQueryCursor = await c
      .queryTable({ table: "ledger.expenses", cursor: "cur_mock_expired" })
      .catch((x: unknown) => x);
    expect(expiredQueryCursor).toMatchObject({
      status: 410,
      code: "handle_expired",
      reason: "expired",
    });

    // State table `valid_from` / `valid_to` in `where` require `valid_during` (04-contract §4).
    const validToWithoutDuring = await c
      .queryTable({
        table: "ledger.monthly_budgets",
        where: [{ field: "valid_to", op: "is_null", value: true }],
      })
      .catch((x: unknown) => x);
    expect(validToWithoutDuring).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "malformed",
      body: { error: { param: "where/0/field" } },
    });

    const validFromWithoutDuring = await c
      .queryTable({
        table: "ledger.monthly_budgets",
        where: [
          { field: "category", op: "=", value: "Groceries" },
          { field: "valid_from", op: ">=", value: "2026-01-01" },
        ],
      })
      .catch((x: unknown) => x);
    expect(validFromWithoutDuring).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "malformed",
      body: { error: { param: "where/1/field" } },
    });

    const validFromOnEventTable = await c
      .queryTable({
        table: "ledger.expenses",
        valid_during: ["2026-01-01", "2027-01-01"],
        where: [{ field: "valid_from", op: ">=", value: "2026-01-01" }],
      })
      .catch((x: unknown) => x);
    expect(validFromOnEventTable).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "malformed",
      body: { error: { param: "where/0/field" } },
    });

    const ongoing = await c.queryTable({
      table: "ledger.monthly_budgets",
      valid_during: ["2026-01-01", "2027-01-01"],
      where: [{ field: "valid_to", op: "is_null", value: true }],
    });
    expect(ongoing.rows.every((r) => r.valid_to === null)).toBe(true);

    const entityRes = await c.queryTable({
      table: "ledger.monthly_budgets",
      entity: `e_${"1".padStart(16, "0")}`,
      detail: "detailed",
    });
    expect(entityRes.rows).toHaveLength(2);

    // Single row lookup + linked metadata.
    const rowRes = await c.queryTable({
      table: "ledger.expenses",
      row: `r_${"1".padStart(16, "0")}`,
      detail: "detailed",
    });
    expect(rowRes.rows).toHaveLength(1);
    expect(rowRes.rows[0]?.detail?.fields["amount"]).toBeDefined();

    const linkedRes = await c.queryTable({ table: "health.wearable_sleep" });
    expect(linkedRes.linked?.default_window_hours).toBe(168);
    expect(linkedRes.rows.every((r) => r.marks?.linked === true)).toBe(true);
    expect(linkedRes.rows.every((r) => r.row === undefined && r.entity === undefined)).toBe(true);

    // #1358 contract checks for single-record `row` / `entity` queries.
    const linkedByRow = await c
      .queryTable({ table: "health.wearable_sleep", row: `r_${"1".padStart(16, "0")}` })
      .catch((x: unknown) => x);
    expect(linkedByRow).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "linked_table",
    });

    const derivedByRow = await c
      .queryTable({ table: "ledger.monthly_summary", row: `r_${"1".padStart(16, "0")}` })
      .catch((x: unknown) => x);
    expect(derivedByRow).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "derived_table",
    });

    const bothRowAndEntity = await c
      .queryTable({
        table: "ledger.expenses",
        row: `r_${"1".padStart(16, "0")}`,
        entity: `e_${"1".padStart(16, "0")}`,
      })
      .catch((x: unknown) => x);
    expect(bothRowAndEntity).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "mutually_exclusive",
    });

    const rowOnState = await c
      .queryTable({ table: "ledger.monthly_budgets", row: `r_${"1".padStart(16, "0")}` })
      .catch((x: unknown) => x);
    expect(rowOnState).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "malformed",
    });

    const entityOnEvent = await c
      .queryTable({ table: "ledger.expenses", entity: `e_${"1".padStart(16, "0")}` })
      .catch((x: unknown) => x);
    expect(entityOnEvent).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "not_state_table",
    });

    // History timeline & as_of.
    const timeline = await c.history({
      mode: "timeline",
      table: "ledger.expenses",
      row: `r_${"1".padStart(16, "0")}`,
      expand_sources: true,
    });
    expect(timeline.mode).toBe("timeline");
    expect(timeline.entries.length).toBeGreaterThanOrEqual(3);

    const asOf = await c.history({
      mode: "as_of",
      table: "ledger.expenses",
      row: `r_${"1".padStart(16, "0")}`,
      as_of: 96,
    });
    expect(asOf.mode).toBe("as_of");
    expect(asOf.rows[0]?.ver).toBe("h96.0");
    expect(asOf.rows[0]?.values["amount"]).toBe("19.00");

    // Sources (normal, truncated 50/64, pending deletion, removed, missing).
    const normalSrc = await c.getSource(MOCK_SOURCE_RECEIPT_ID);
    expect(normalSrc.text).toContain("Fresh Market");
    const bulkSrc = await c.getSource(MOCK_SOURCE_BULK_ID);
    expect(bulkSrc.produced).toHaveLength(50);
    expect(bulkSrc.produced_total).toBe(64);
    const pendingDelSrc = await c.getSource(MOCK_SOURCE_PENDING_DEL_ID);
    expect(pendingDelSrc.deletion?.state).toBe("pending");
    expect(pendingDelSrc.text).toBeUndefined();
    const removedSrc = await c.getSource(MOCK_SOURCE_REMOVED_ID);
    expect(removedSrc.deletion?.state).toBe("removed");
    expect(removedSrc.produced).toBeUndefined();
    const missingSrc = await c.getSource("s_missing").catch((x: unknown) => x);
    expect(missingSrc).toMatchObject({ status: 404, code: "not_found" });

    // Activity feed + tables + wait_ms clamping + handle_expired.
    const feed = await c.getActivity({
      slot: "ledger",
      after: { seq: 99, restore_count: 0 },
      wait_ms: 99_999,
    });
    expect(feed.entries).toHaveLength(1);
    expect(m.seen[m.seen.length - 1]?.url).toContain("after=99%3A0");
    expect(m.seen[m.seen.length - 1]?.url).toContain("wait_ms=30000");

    const endFeed = await c.getActivity({ slot: "ledger", after: "end" });
    expect(endFeed.entries).toHaveLength(0);

    const expired = await c
      .getActivity({ after: { seq: 1, restore_count: 2 } })
      .catch((x: unknown) => x);
    expect(expired).toMatchObject({ status: 410, code: "handle_expired", reason: "restored" });

    const tablesAct = await c.getActivityTables(MOCK_LEDGER_SLOT_ID, {
      after: { seq: 50, restore_count: 0 },
    });
    expect(tablesAct.mode).toBe("tables");
    expect(tablesAct.tables.length).toBeGreaterThan(0);
  });

  it("pending detail, resolve error semantics, and privacy deletion flow work end-to-end against /web mock", async () => {
    const serverStore = createMockStore();
    const serverScenario: MockScenario = { mode: "server", state: "ok", store: serverStore };
    const sm = mockFetch(serverScenario);
    const serverClient = new WebClient({ fetch: sm.fetch });
    await serverClient.readSession();

    // Pending list cursor pagination + value-free summary + oldest-first ordering.
    const p1 = await serverClient.listPending({ status: "open", summary: true, limit: 3 });
    expect(p1.items).toHaveLength(3);
    expect(p1.next_cursor).toBe("cur_pending_3");
    for (let i = 1; i < p1.items.length; i++) {
      const prevAt = p1.items[i - 1]?.opened_at ?? "";
      const curAt = p1.items[i]?.opened_at ?? "";
      expect(prevAt <= curAt).toBe(true);
    }
    const p2 = await serverClient.listPending({
      status: "open",
      summary: true,
      limit: 3,
      ...(p1.next_cursor !== undefined ? { cursor: p1.next_cursor } : {}),
    });
    expect(p2.items.length).toBeGreaterThan(0);

    // Out-of-range status/type/limit return 400; unknown slot returns 404; malformed item ID returns 400.
    const badStatus = await handleMock(serverScenario, {
      method: "GET",
      url: "/web/pending?status=bogus",
      headers: {},
      body: "",
    });
    expect(badStatus.status).toBe(400);

    const badType = await handleMock(serverScenario, {
      method: "GET",
      url: "/web/pending?type=unknown_kind",
      headers: {},
      body: "",
    });
    expect(badType.status).toBe(400);

    const badLimitZero = await handleMock(serverScenario, {
      method: "GET",
      url: "/web/pending?limit=0",
      headers: {},
      body: "",
    });
    expect(badLimitZero.status).toBe(400);

    const badLimitHigh = await handleMock(serverScenario, {
      method: "GET",
      url: "/web/pending?limit=201",
      headers: {},
      body: "",
    });
    expect(badLimitHigh.status).toBe(400);

    const unknownSlotPending = await serverClient
      .listPending({ slot: "no_such_slot" })
      .catch((x: unknown) => x);
    expect(unknownSlotPending).toMatchObject({ status: 404, code: "not_found", reason: "slot" });

    const badItemId = await serverClient.getPendingItem("not-a-valid-id").catch((x: unknown) => x);
    expect(badItemId).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "malformed",
    });

    // Server mode returns confirm_url for user_session_only; local mode strips it.
    const serverUserOnly = await serverClient.getPendingItem(MOCK_PENDING_2_ID);
    expect(serverUserOnly.user_session_only).toEqual(["confirm"]);
    expect(serverUserOnly.confirm_url).toContain("https://");

    const localScenario: MockScenario = { mode: "local", state: "ok" };
    const lm = mockFetch(localScenario);
    const localClient = new WebClient({ fetch: lm.fetch });
    await localClient.redeem("mock-local-code");
    const localUserOnly = await localClient.getPendingItem(MOCK_PENDING_2_ID);
    expect(localUserOnly.user_session_only).toEqual(["confirm"]);
    expect(localUserOnly.confirm_url).toBeUndefined();

    // Missing item_ver on non-cancel resolve answers 409 read_first (zero fallback on /web).
    const conflict = await serverClient.getPendingItem(MOCK_PENDING_1_ID);
    const readFirstErr = await serverClient
      .resolvePendingItem(MOCK_PENDING_1_ID, { decision: "keep_effective" })
      .catch((x: unknown) => x);
    expect(readFirstErr).toMatchObject({ status: 409, code: "read_first", reason: "no_read" });

    // Stale item_ver answers 409 confirmation_mismatch carrying `current` (never auto-retried).
    const callsBeforeMismatch = sm.seen.length;
    const mismatchErr = await serverClient
      .resolvePendingItem(MOCK_PENDING_1_ID, {
        decision: "keep_effective",
        item_ver: "iv_stale_0",
      })
      .catch((x: unknown) => x);
    expect(mismatchErr).toMatchObject({ status: 409, code: "confirmation_mismatch" });
    expect((mismatchErr as WebError).body?.error["current"]).toMatchObject({
      id: MOCK_PENDING_1_ID,
      item_ver: conflict.item_ver,
    });
    expect(sm.seen.length - callsBeforeMismatch).toBe(1);

    // Submitting a user_session_only decision over /web answers 403 insufficient_scope.
    const forbiddenErr = await serverClient
      .resolvePendingItem(MOCK_PENDING_2_ID, {
        decision: "confirm",
        item_ver: serverUserOnly.item_ver,
      })
      .catch((x: unknown) => x);
    expect(forbiddenErr).toMatchObject({ status: 403, code: "insufficient_scope" });

    // Already closed item and overdue deletion answer 409 item_closed.
    const closedErr = await serverClient
      .resolvePendingItem(MOCK_PENDING_8_ID, { decision: "confirm", item_ver: "iv_resolved_8" })
      .catch((x: unknown) => x);
    expect(closedErr).toMatchObject({ status: 409, code: "item_closed" });

    const overdueErr = await serverClient
      .resolvePendingItem(MOCK_PENDING_7_ID, { decision: "cancel" })
      .catch((x: unknown) => x);
    expect(overdueErr).toMatchObject({ status: 409, code: "item_closed", reason: "expired" });

    // Schema change item carries `SchemaChange.from` and confirms cleanly with `item_ver`.
    const schemaItem = await serverClient.getPendingItem(MOCK_PENDING_5_ID);
    expect(schemaItem.type).toBe("schema_change");
    if (schemaItem.type === "schema_change") {
      expect(schemaItem.changes[0]?.from).toBe("memo");
    }
    const schemaResolved = await serverClient.resolvePendingItem(MOCK_PENDING_5_ID, {
      decision: "confirm",
      item_ver: schemaItem.item_ver,
    });
    expect(schemaResolved.status).toBe("resolved");
    expect(schemaResolved.schema).toEqual({ switched: true, sv: 5 });

    // Schema change whose migration fails returns 200 with `switched: false` and `migration.state`.
    const failedSchemaItem = await serverClient.getPendingItem(MOCK_PENDING_10_ID);
    const failedSchemaResolved = await serverClient.resolvePendingItem(MOCK_PENDING_10_ID, {
      decision: "confirm",
      item_ver: failedSchemaItem.item_ver,
    });
    expect(failedSchemaResolved.status).toBe("resolved");
    expect(failedSchemaResolved.schema).toMatchObject({
      switched: false,
      migration: { target_sv: 3, state: "failed" },
    });

    // Conflict take_candidate carries candidate index and omits `id` from JSON body.
    const conflictResolved = await serverClient.resolvePendingItem(MOCK_PENDING_1_ID, {
      decision: "take_candidate",
      item_ver: conflict.item_ver,
      candidate: 0,
      note: "Verified on receipt",
    });
    expect(conflictResolved.status).toBe("resolved");
    const lastResolveBody = JSON.parse(sm.seen[sm.seen.length - 1]?.body ?? "{}") as Record<
      string,
      unknown
    >;
    expect(lastResolveBody["id"]).toBeUndefined();
    expect(lastResolveBody["candidate"]).toBe(0);

    // Privacy deletion preview refuses `limit` and `cursor` with 501, and returns full unpaged rows + effects.
    const pagedLimitErr = await serverClient
      .previewPrivacyDeletion({ sources: [MOCK_SOURCE_BULK_ID], limit: 50 })
      .catch((x: unknown) => x);
    expect(pagedLimitErr).toMatchObject({ status: 501, code: "not_in_this_version" });

    const pagedCursorErr = await serverClient
      .previewPrivacyDeletion({ sources: [MOCK_SOURCE_BULK_ID], cursor: "cur_del_50" })
      .catch((x: unknown) => x);
    expect(pagedCursorErr).toMatchObject({ status: 501, code: "not_in_this_version" });

    // 501 unsupported deletion shapes: premise and pending_items_touched.
    const premiseDelErr = await serverClient
      .previewPrivacyDeletion({ sources: [MOCK_SOURCE_PREMISE_ID] })
      .catch((x: unknown) => x);
    expect(premiseDelErr).toMatchObject({
      status: 501,
      code: "not_in_this_version",
      reason: "not_implemented",
      body: { error: { kind: "premise" } },
    });

    const flaggedDelErr = await serverClient
      .previewPrivacyDeletion({ sources: [MOCK_SOURCE_FLAGGED_ID] })
      .catch((x: unknown) => x);
    expect(flaggedDelErr).toMatchObject({
      status: 501,
      code: "not_in_this_version",
      reason: "not_implemented",
      body: { error: { kind: "pending_items_touched", items: [MOCK_PENDING_6_ID] } },
    });

    const bulkPreview = await serverClient.previewPrivacyDeletion({
      sources: [MOCK_SOURCE_BULK_ID],
    });
    expect(bulkPreview.kind).toBe("privacy");
    expect(bulkPreview.grace_until).toBeTruthy();
    expect(bulkPreview.rows).toHaveLength(64);
    expect(bulkPreview.totals.rows).toBe(64);
    expect(bulkPreview.next_cursor).toBeUndefined();
    expect(bulkPreview.now_removes_others?.length).toBeGreaterThan(0);
    expect(bulkPreview.now_effective.length).toBeGreaterThan(0);
    expect(bulkPreview.group_keys_cleared?.length).toBeGreaterThan(0);

    // Whole-slot deletion preview and immediate deletion are refused with 403 on /web.
    const slotDelAns = await handleMock(serverScenario, {
      method: "POST",
      url: "/web/deletions/preview",
      headers: { "x-csrf-token": "mock-csrf-token" },
      body: JSON.stringify({ kind: "slot", slot_id: MOCK_LEDGER_SLOT_ID }),
    });
    expect(slotDelAns.status).toBe(403);
    expect((slotDelAns.body as { error: { code: string } }).error.code).toBe("insufficient_scope");

    const immediateAns = await handleMock(serverScenario, {
      method: "POST",
      url: "/web/deletions",
      headers: { "x-csrf-token": "mock-csrf-token" },
      body: JSON.stringify({ confirm: bulkPreview.confirm, immediate: true }),
    });
    expect(immediateAns.status).toBe(403);

    // Unknown `dc_` returns 400 malformed (never fabricates a deletion).
    const unknownConfirmErr = await serverClient
      .confirmPrivacyDeletion("dc_unknown_never_issued")
      .catch((x: unknown) => x);
    expect(unknownConfirmErr).toMatchObject({
      status: 400,
      code: "invalid_argument",
      reason: "malformed",
    });

    // preview_outdated carries `confirm` and `confirm_expires_at` beside `preview` (real server shape).
    const outdatedErr = await serverClient
      .confirmPrivacyDeletion("dc_mock_outdated")
      .catch((x: unknown) => x);
    expect(outdatedErr).toMatchObject({ status: 409, code: "preview_outdated" });
    const outdatedBody = (outdatedErr as WebError).body?.error;
    expect(outdatedBody?.["confirm"]).toBe("dc_mock_refreshed_1");
    expect(
      (outdatedBody?.["preview"] as Record<string, unknown> | undefined)?.["confirm"],
    ).toBeUndefined();
    expect(extractPreviewOutdated(outdatedErr)?.confirm).toBe("dc_mock_refreshed_1");

    // preview_refused without a new preview surfaces refusal & linked deletion ID.
    const refusedErr = await serverClient
      .confirmPrivacyDeletion("dc_mock_refused")
      .catch((x: unknown) => x);
    expect(refusedErr).toMatchObject({ status: 409, code: "preview_outdated" });
    expect(extractPreviewOutdated(refusedErr)).toBeUndefined();
    expect(extractPreviewRefused(refusedErr)?.deletionIds).toEqual([MOCK_PENDING_4_ID]);

    // Full interactive lifecycle: preview -> confirm (202) -> open pending detail -> cancel -> replay `dc_` (202 replayed: true).
    const receiptPreview = await serverClient.previewPrivacyDeletion({
      sources: [MOCK_SOURCE_RECEIPT_ID],
    });
    const receipt = await serverClient.confirmPrivacyDeletion(receiptPreview.confirm);
    expect(receipt.kind).toBe("privacy");
    expect(receipt.replayed).toBeUndefined();
    expect(receipt.deletion.cancel_with.decision).toBe("cancel");

    const createdItem = await serverClient.getPendingItem(receipt.deletion.id);
    expect(createdItem.type).toBe("deletion");
    expect(createdItem.decisions).toEqual(["cancel"]);

    const cancelled = await serverClient.resolvePendingItem(receipt.deletion.id, {
      decision: "cancel",
    });
    expect(cancelled.status).toBe("resolved");
    expect(cancelled.decision).toBe("cancel");

    // Re-submitting an already-used `dc_` (even after cancellation) returns 202 with `replayed: true`.
    const replayedReceipt = await serverClient.confirmPrivacyDeletion(receiptPreview.confirm);
    expect(replayedReceipt.replayed).toBe(true);
    expect(replayedReceipt.deletion.id).toBe(receipt.deletion.id);

    // Re-previewing an already-used `dc_` returns 410 handle_expired (`executed`).
    const repreviewExecuted = await serverClient
      .previewPrivacyDeletion({ confirm: receiptPreview.confirm })
      .catch((x: unknown) => x);
    expect(repreviewExecuted).toMatchObject({
      status: 410,
      code: "handle_expired",
      reason: "executed",
    });

    // Existing open deletion item detail lists sources & capped 50/54 rows.
    const existingDel = await serverClient.getPendingItem(MOCK_PENDING_4_ID);
    expect(existingDel.type).toBe("deletion");
    if (existingDel.type === "deletion") {
      expect(existingDel.rows).toHaveLength(50);
      expect(existingDel.totals.rows).toBe(54);
    }
  });
});
