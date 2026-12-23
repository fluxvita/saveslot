// The Artifact endpoints over HTTP (05-surfaces §14; 04-contract §18), on the local service's
// socket: each route onto its operation, the Spec's text taken from the body as written, an
// evaluation's `If-None-Match`, and `artifact.get`'s parameters in its query string (`p.<name>`).
// Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { httpDriver, httpRequest, type Reply } from "./http-driver.fixture.ts";
import { type RunningService, runService } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-http-artifacts-"));
const home = join(root, "home");
const lines: string[] = [];
let service: RunningService;
let session = "";

const http = (o: Parameters<typeof httpRequest>[1]) => httpRequest(home, o);
const driver = httpDriver(() => home);
type Loose = ReturnType<typeof JSON.parse>;
const json = (r: Reply): Loose => JSON.parse(r.body);
const err = (r: Reply) => (json(r) as { error: Record<string, unknown> }).error;

/** The Spec the tests save: a date range and a choice, one query using both. */
const SPEC = {
  spec_version: 1,
  title: "Notes by period",
  params: {
    period: {
      kind: "date_range",
      label: "Period",
      default: "this_month",
      presets: ["last_7_days"],
      custom: true,
      max_days: 31,
    },
    kind: {
      kind: "choice",
      label: "Kind",
      value_type: "text",
      options: [
        { value: "café", label: "Café" },
        { value: "all", label: "All" },
      ],
      default: "all",
    },
  },
  queries: {
    notes: {
      sql: "SELECT count(*) AS n FROM expenses WHERE date BETWEEN $1 AND $2 AND ($3 = 'all' OR note = $3)",
      args: [{ param: "period", part: "from" }, { param: "period", part: "to" }, { param: "kind" }],
    },
  },
  blocks: [{ id: "n", type: "stats", query: "notes", items: [{ label: "Notes", column: "n" }] }],
};

let id = "";

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  session = readFileSync(sessionFile(home), "utf8").trim();
  service = await runService({ home, version: "t", signals: false, log: (l) => lines.push(l) });
  expect(service.state).toBe("ready");
  const draft = await driver(session, "schema_draft", {
    document: {
      slot: "ledger",
      base_version: null,
      timezone: "Asia/Shanghai",
      tables: [
        {
          name: "expenses",
          kind: "base",
          description: "one row per expense",
          time: { type: "event", field: "date" },
          fields: [
            { name: "date", type: "date", required: true, description: "the day" },
            { name: "note", type: "text", description: "what for" },
          ],
        },
      ],
    },
  });
  if (!("result" in draft)) throw new Error(JSON.stringify(draft.error));
  // Created with spacing of its own: the text stored is the body's, the Spec as written.
  const body = `{"slot": "ledger",   "spec" :  ${JSON.stringify(SPEC, null, 3)} }`;
  const r = await http({ method: "POST", path: "/v1/artifacts", token: session, body });
  expect(r.status).toBe(200);
  id = json(r).artifact.id;
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("the Artifact endpoints", () => {
  it(
    "the catalog, the list, one Artifact and its health",
    async () => {
      const catalog = await http({
        method: "GET",
        path: "/v1/artifacts/catalog?block_type=stats",
        token: session,
      });
      expect(catalog.status).toBe(200);
      const list = await http({ method: "GET", path: "/v1/artifacts?slot=ledger", token: session });
      expect(json(list).artifacts.map((a: Loose) => a.id)).toEqual([id]);
      const got = await http({ method: "GET", path: `/v1/artifacts/${id}?rev=1`, token: session });
      expect(json(got)).toMatchObject({ artifact: { id, rev: 1 }, spec: { title: SPEC.title } });
      expect(Object.keys(json(got).spec)).toEqual(Object.keys(SPEC));
      const health = await http({
        method: "GET",
        path: `/v1/artifacts/${id}/health`,
        token: session,
      });
      expect(json(health)).toMatchObject({ health: "ok" });
      // An ID that names nothing, or is not of an ID's form: not_found, naming nothing.
      for (const other of [`ar_${"Z".repeat(16)}`, "nothing"]) {
        const r = await http({ method: "GET", path: `/v1/artifacts/${other}`, token: session });
        expect([r.status, err(r)["code"], err(r)["reason"]]).toEqual([
          404,
          "not_found",
          "artifact",
        ]);
      }
    },
    T,
  );

  it(
    "a body that names the Artifact the path names, or gives spec twice: invalid_argument",
    async () => {
      const inBody = await http({
        method: "POST",
        path: `/v1/artifacts/${id}/evaluate`,
        token: session,
        body: JSON.stringify({ artifact: id }),
      });
      expect([inBody.status, err(inBody)["param"]]).toEqual([400, "artifact"]);
      const twice = await http({
        method: "POST",
        path: "/v1/artifacts",
        token: session,
        body: `{"slot": "ledger", "spec": ${JSON.stringify(SPEC)}, "spec": ${JSON.stringify(SPEC)}}`,
      });
      expect([twice.status, err(twice)["param"]]).toEqual([400, "spec"]);
    },
    T,
  );

  it(
    "a parameter an Artifact operation does not take: invalid_argument (malformed), naming it, as every operation does",
    async () => {
      const refused = async (method: string, path: string, body?: unknown) => {
        const r = await http({
          method,
          path,
          token: session,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return [r.status, err(r)["code"], err(r)["reason"], err(r)["param"]];
      };
      const bad = (param: string) => [400, "invalid_argument", "malformed", param];
      expect(await refused("GET", "/v1/artifacts/catalog?block_typ=stats")).toEqual(
        bad("block_typ"),
      );
      expect(await refused("GET", "/v1/artifacts?slots=ledger")).toEqual(bad("slots"));
      expect(await refused("GET", `/v1/artifacts/${id}?revision=1`)).toEqual(bad("revision"));
      expect(await refused("GET", `/v1/artifacts/${id}/health?deep=true`)).toEqual(bad("deep"));
      expect(await refused("POST", `/v1/artifacts/${id}/evaluate`, { param: {} })).toEqual(
        bad("param"),
      );
      expect(
        await refused("POST", "/v1/artifacts", { slot: "ledger", spec: SPEC, title: "x" }),
      ).toEqual(bad("title"));
      const got = json(await http({ method: "GET", path: `/v1/artifacts/${id}`, token: session }));
      const base = got.artifact.rev_token as string;
      expect(
        await refused("PATCH", `/v1/artifacts/${id}`, { base_rev: base, patch: [], notes: "x" }),
      ).toEqual(bad("notes"));
      expect(
        await refused("POST", `/v1/artifacts/${id}/restore`, {
          base_rev: base,
          to_rev: 1,
          force: true,
        }),
      ).toEqual(bad("force"));
      expect(
        await refused(
          "DELETE",
          `/v1/artifacts/${id}?base_rev=${encodeURIComponent(base)}&force=true`,
        ),
      ).toEqual(bad("force"));
      // Nothing was changed by the writes refused.
      const after = json(
        await http({ method: "GET", path: `/v1/artifacts/${id}`, token: session }),
      );
      expect(after.artifact.rev_token).toBe(base);
    },
    T,
  );

  it(
    "the Spec is the body's text, not the object parsed from it: a key given twice in it is refused",
    async () => {
      // JSON.parse keeps the last of two keys; the text as written has both, and a Spec's text
      // with a key twice is not a Spec (01-spec-format §1).
      const text = JSON.stringify(SPEC).replace('"title":', '"title": "first", "title":');
      const r = await http({
        method: "POST",
        path: "/v1/artifacts",
        token: session,
        body: `{"slot": "ledger", "spec": ${text}}`,
      });
      expect([r.status, err(r)["code"]]).toEqual([422, "validation_failed"]);
    },
    T,
  );

  it(
    "an evaluation, then the same with its etag in If-None-Match: not_modified, a 200",
    async () => {
      const first = await http({
        method: "POST",
        path: `/v1/artifacts/${id}/evaluate`,
        token: session,
        body: "{}",
      });
      expect(first.status).toBe(200);
      expect(first.headers["cache-control"]).toBe("no-store");
      const etag = json(first).etag as string;
      const again = await http({
        method: "POST",
        path: `/v1/artifacts/${id}/evaluate`,
        token: session,
        body: "{}",
        headers: { "if-none-match": etag },
      });
      expect([again.status, json(again)]).toEqual([200, { not_modified: true, etag }]);
      const both = await http({
        method: "POST",
        path: `/v1/artifacts/${id}/evaluate`,
        token: session,
        body: JSON.stringify({ if_none_match: etag }),
        headers: { "if-none-match": etag },
      });
      expect([both.status, err(both)["param"]]).toEqual([400, "if_none_match"]);
      // As RFC 9110 writes an entity-tag: quoted, the same etag. On an Artifact of its own: a
      // check of the same one waits out its interval.
      const other = json(
        await http({
          method: "POST",
          path: "/v1/artifacts",
          token: session,
          body: JSON.stringify({ slot: "ledger", spec: { ...SPEC, title: "Quoted" } }),
        }),
      ).artifact.id as string;
      const evaluate = (headers: Record<string, string> = {}) =>
        http({
          method: "POST",
          path: `/v1/artifacts/${other}/evaluate`,
          token: session,
          body: "{}",
          headers,
        });
      const its = json(await evaluate()).etag as string;
      const quoted = await evaluate({ "if-none-match": `"${its}"` });
      expect([quoted.status, json(quoted)]).toEqual([200, { not_modified: true, etag: its }]);
      // A weak one, a list, `*`: refused, an evaluation comparing one etag exactly.
      for (const v of [`W/"${etag}"`, `"${etag}", "other"`, "*"]) {
        const r = await http({
          method: "POST",
          path: `/v1/artifacts/${id}/evaluate`,
          token: session,
          body: "{}",
          headers: { "if-none-match": v },
        });
        expect([r.status, err(r)["reason"], err(r)["param"]], v).toEqual([
          400,
          "malformed",
          "if_none_match",
        ]);
      }
    },
    T,
  );
});

describe("artifact.get's parameters in its query string (p.<name>)", () => {
  const get = (q: string) =>
    http({ method: "GET", path: `/v1/artifacts/${id}?${q}`, token: session });

  it(
    "with evaluate: a preset, a range of two dates, a choice percent-encoded and in another normal form",
    async () => {
      const preset = await get("evaluate=true&p.period=last_7_days");
      expect(json(preset).evaluation.params.period).toMatchObject({ preset: "last_7_days" });
      const range = await get("evaluate=true&p.period=2026-12-01..2026-12-10");
      expect(json(range).evaluation.params.period).toEqual({
        kind: "date_range",
        from: "2026-12-01",
        to: "2026-12-10",
      });
      // "café" with its accent decomposed (e + U+0301), percent-encoded: the option, in NFC.
      const choice = await get(`evaluate=true&p.kind=${encodeURIComponent("café")}`);
      expect(json(choice).evaluation.params.kind).toEqual({ kind: "choice", value: "café" });
    },
    T,
  );

  it.each([
    ["without evaluate", "p.kind=all", "p.kind"],
    [
      "with params in no other form: a name the Spec does not declare",
      "evaluate=true&p.colour=red",
      "p.colour",
    ],
    ["one end of a range only", "evaluate=true&p.period=2026-12-01..", "p.period"],
    ["an end that is not a date", "evaluate=true&p.period=2026-12-01..soon", "p.period"],
    ["from after to", "evaluate=true&p.period=2026-12-10..2026-12-01", "p.period"],
    ["a preset not offered", "evaluate=true&p.period=this_year", "p.period"],
    ["a choice not offered", "evaluate=true&p.kind=bar", "p.kind"],
    ["over max_days", "evaluate=true&p.period=2026-01-01..2026-03-01", "p.period"],
    ["the same parameter twice", "evaluate=true&p.kind=all&p.kind=all", "p.kind"],
  ])(
    "%s: invalid_argument at the parameter as the query string names it",
    async (_n, q, param) => {
      const r = await get(q);
      expect([r.status, err(r)["code"], err(r)["reason"], err(r)["param"]]).toEqual([
        400,
        "invalid_argument",
        "malformed",
        param,
      ]);
    },
    T,
  );

  it(
    "refused as the evaluation's body refuses the same parameters: the same reason, the names checked before the values",
    async () => {
      const evaluate = (params: Record<string, unknown>) =>
        http({
          method: "POST",
          path: `/v1/artifacts/${id}/evaluate`,
          token: session,
          body: JSON.stringify({ params }),
        });
      for (const [q, params] of [
        ["evaluate=true&p.colour=red", { colour: "red" }],
        // A bad value before a name not declared: the name is what is refused, in both.
        [
          "evaluate=true&p.period=2026-12-01..soon&p.colour=red",
          { period: { from: "2026-12-01", to: "soon" }, colour: "red" },
        ],
      ] as const) {
        const byQuery = err(await get(q));
        const byBody = err(await evaluate(params));
        expect([byQuery["code"], byQuery["reason"]]).toEqual([byBody["code"], byBody["reason"]]);
        expect(byQuery["param"]).toBe("p.colour");
        expect(byBody["param"]).toBe("params/colour");
      }
    },
    T,
  );

  it(
    "params without evaluate: refused at params, before the Artifact is read (04-contract §18)",
    async () => {
      const params = encodeURIComponent('{"kind":"all"}');
      for (const path of [
        `/v1/artifacts/${id}?params=${params}`,
        `/v1/artifacts/${id}?evaluate=false&params=${params}`,
        // No such Artifact: the same refusal, not not_found.
        `/v1/artifacts/ar_0123456789ABCDEF?params=${params}`,
      ]) {
        const r = await http({ method: "GET", path, token: session });
        expect([r.status, err(r)["code"], err(r)["reason"], err(r)["param"]], path).toEqual([
          400,
          "invalid_argument",
          "malformed",
          "params",
        ]);
      }
      // p.<name> without evaluate, on no Artifact: refused at it, also before the read.
      const r = await http({
        method: "GET",
        path: "/v1/artifacts/ar_0123456789ABCDEF?p.kind=all",
        token: session,
      });
      expect([r.status, err(r)["reason"], err(r)["param"]]).toEqual([400, "malformed", "p.kind"]);
    },
    T,
  );

  it(
    "a caller's own query_params is no way in: a parameter the operation does not take, refused",
    async () => {
      for (const q of ["evaluate=true&query_params=x&p.kind=all", "query_params=x"]) {
        const r = await get(q);
        expect([r.status, err(r)["reason"], err(r)["param"]], q).toEqual([
          400,
          "malformed",
          "query_params",
        ]);
      }
      // The query string's p.<name> are taken apart as before.
      const r = await get("evaluate=true&p.kind=all");
      expect(json(r).evaluation.params.kind).toEqual({ kind: "choice", value: "all" });
    },
    T,
  );

  it(
    "the service's log has no query string, so no parameter's value",
    async () => {
      const before = lines.length;
      await get("evaluate=true&p.kind=all&p.period=2026-12-01..2026-12-10");
      const logged = lines.slice(before).join("\n");
      expect(logged).not.toContain("2026-12-01");
      expect(logged).not.toContain("p.kind");
      expect(logged).not.toContain("evaluate=true");
    },
    T,
  );
});

describe("the writes", () => {
  it(
    "a patch, a restore, a stale deletion refused, a deletion",
    async () => {
      const got = json(await http({ method: "GET", path: `/v1/artifacts/${id}`, token: session }));
      const token = got.artifact.rev_token as string;
      const patched = await http({
        method: "PATCH",
        path: `/v1/artifacts/${id}`,
        token: session,
        body: JSON.stringify({
          base_rev: token,
          patch: [{ op: "replace", path: "/title", value: "Notes, renamed" }],
        }),
      });
      expect(json(patched)).toMatchObject({ rev: 2, artifact: { title: "Notes, renamed" } });
      const restored = await http({
        method: "POST",
        path: `/v1/artifacts/${id}/restore`,
        token: session,
        body: JSON.stringify({ base_rev: json(patched).artifact.rev_token, to_rev: 1 }),
      });
      expect(json(restored)).toMatchObject({ rev: 3, artifact: { title: SPEC.title } });
      const stale = await http({
        method: "DELETE",
        path: `/v1/artifacts/${id}?base_rev=${token}`,
        token: session,
      });
      expect([stale.status, err(stale)["code"]]).toEqual([409, "artifact_outdated"]);
      const deleted = await http({
        method: "DELETE",
        path: `/v1/artifacts/${id}?base_rev=${json(restored).artifact.rev_token}`,
        token: session,
      });
      expect(json(deleted)).toMatchObject({ artifact: { id }, revisions: 3 });
    },
    T,
  );

  it(
    "a connection cannot be issued saveslot.artifact, so its writes are refused as a reader's",
    async () => {
      const issued = await driver(session, "connections.issue", {
        name: "artifact-reader",
        scopes: ["saveslot.read"],
      });
      if (!("result" in issued)) throw new Error(JSON.stringify(issued.error));
      const reader = String(issued.result["token"]);
      const r = await http({
        method: "POST",
        path: "/v1/artifacts",
        token: reader,
        body: JSON.stringify({ slot: "ledger", spec: SPEC }),
      });
      expect([r.status, err(r)["required_scope"]]).toEqual([403, "saveslot.artifact"]);
      const list = await http({ method: "GET", path: "/v1/artifacts", token: reader });
      expect(list.status).toBe(200);
    },
    T,
  );
});

it(
  "creates and reads a page with two sources through HTTP",
  async () => {
    const draft = await driver(session, "schema_draft", {
      document: {
        slot: "budget",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "limits",
            kind: "base",
            description: "one per day",
            time: { type: "none" },
            fields: [{ name: "day", type: "date", description: "day" }],
          },
        ],
      },
    });
    expect(draft).toHaveProperty("result");
    const body = JSON.stringify({
      slot: "ledger",
      additional_slots: ["budget"],
      spec: {
        spec_version: 1,
        title: "Budget",
        queries: {
          notes: {
            sql: "SELECT count(*) AS n FROM ledger.expenses e JOIN budget.limits b ON e.date=b.day",
          },
        },
        blocks: SPEC.blocks,
      },
    });
    const created = await http({ method: "POST", path: "/v1/artifacts", token: session, body });
    expect(created.status).toBe(200);
    const page = json(created).artifact;
    expect(page.sources.map((s: Loose) => s.slot_name)).toEqual(["ledger", "budget"]);
    const got = await http({
      method: "GET",
      path: `/v1/artifacts/${page.id}?evaluate=true`,
      token: session,
    });
    expect(json(got).evaluation.query_sources.notes).toHaveLength(2);
    expect(json(got).evaluation.query_versions.notes).toEqual(json(got).evaluation.source_versions);
    expect(Object.keys(json(got).evaluation.query_versions.notes)).toHaveLength(2);
    expect(json(got).evaluation.queries.notes.rows).toEqual([["0"]]);
  },
  T,
);
