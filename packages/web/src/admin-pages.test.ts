// The read audit and the connections (docs/spec/13-web-viewer/05-browsing.md §1, §2).

import { fileURLToPath } from "node:url";
import type { Connection, ReadRecord } from "@fluxvita/saveslot-contract";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebClient, WebError } from "./client.ts";
import { type CursorPage, everyPage, loadCursorPage } from "./cursor-list.ts";
import { getStrings, type ViewerLocale } from "./i18n.ts";
import { MOCK_CONNECTIONS, MOCK_READS } from "./mock/admin-fixtures.ts";
import { RequestGate } from "./request-gate.ts";

let server: ViteDevServer;
let ReadRow: ComponentType<{ readonly read: ReadRecord; readonly locale: ViewerLocale }>;
let ConnectionRow: ComponentType<{
  readonly connection: Connection;
  readonly locale: ViewerLocale;
  readonly onAction: (action: "revoke" | "rename" | "narrow") => void;
}>;

beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
    logLevel: "error",
  });
  ({ ReadRow } = (await server.ssrLoadModule("/src/components/ReadsPage.tsx")) as {
    ReadRow: typeof ReadRow;
  });
  ({ ConnectionRow } = (await server.ssrLoadModule("/src/components/ConnectionsPage.tsx")) as {
    ConnectionRow: typeof ConnectionRow;
  });
}, 60_000);
afterAll(() => server?.close());

const at = <T>(list: readonly T[], i: number): T => {
  const found = list[i];
  if (found === undefined) throw new Error(`no entry ${i}`);
  return found;
};

describe("a read", () => {
  const row = (i: number, locale: ViewerLocale = "en") =>
    renderToStaticMarkup(createElement(ReadRow, { read: at(MOCK_READS, i), locale }));

  it("shows the reader, the versions read, and how many are not listed", () => {
    const html = row(0);
    expect(html).toContain("Desktop assistant");
    expect(html).toContain("60 row versions read");
    expect(html).toContain("version 98");
    expect(html).toContain("58 more not listed");
    expect(html).toContain("ledger.expenses");
    expect(html).not.toContain("ledger.ledger");
  });

  it("shows a table kept as a whole, a source, an Artifact, the user session and a revoked reader", () => {
    expect(row(1)).toContain("health.workouts: many rows");
    expect(row(2)).toContain("Source text");
    expect(row(3)).toContain("Evaluating the Artifact");
    expect(row(3)).toContain("User session");
    expect(row(4)).toContain("Revoked");
    expect(row(4)).toContain("Connection self-check");
  });

  it("marks a table dropped since, and only that one", () => {
    expect(row(5)).toContain("health.sleep (dropped)");
    expect(row(5)).not.toContain("ledger.expenses (dropped)");
    expect(row(5, "zh-CN")).toContain("health.sleep (已移除)");
  });
});

describe("a connection", () => {
  const row = (i: number) =>
    renderToStaticMarkup(
      createElement(ConnectionRow, {
        connection: at(MOCK_CONNECTIONS, i),
        locale: "en",
        onAction: () => {},
      }),
    );

  it("tells every slot, some and none apart", () => {
    const s = getStrings("en");
    expect(row(0)).toContain(s.connectionAllSlots);
    expect(row(1)).toContain("<dd>health</dd>");
    expect(row(2)).toContain(s.connectionNoSlots);
    expect(row(2)).not.toContain(s.connectionAllSlots);
  });

  it("says which one was issued soon after signing in with nobody asked, and to revoke it while in use", () => {
    const of = (more: Partial<Connection>, locale: ViewerLocale) =>
      renderToStaticMarkup(
        createElement(ConnectionRow, {
          connection: { ...at(MOCK_CONNECTIONS, 1), ...more },
          locale,
          onAction: () => {},
        }),
      );
    for (const locale of ["en", "zh-CN"] as const) {
      // As rendered: the apostrophes escaped.
      const said = (x: string) => x.replaceAll("'", "&#x27;");
      const s = getStrings(locale);
      const [live, ended] = [true, false].map((x) => `>${said(s.connectionRecentLogin(x))}</p>`);
      expect(live).not.toBe(ended);
      expect(of({ issued_via: "recent_login" }, locale)).toContain(live);
      for (const state of ["revoked", "disabled"] as const)
        expect(of({ issued_via: "recent_login", state }, locale)).toContain(ended);
      expect(of({}, locale)).not.toContain("wv-connection-note");
    }
  });

  it("does not say never used when no use is on record, and shows a revoked one as such", () => {
    expect(row(1)).toContain("No use on record");
    expect(row(3)).toContain("Revoked");
  });

  it("offers only what is not certain to be refused", () => {
    const s = getStrings("en");
    const offered = (i: number) =>
      [s.connectionRename, s.connectionNarrow, s.connectionRevoke].filter((x) =>
        row(i).includes(`>${x}</button>`),
      );
    expect(offered(0)).toEqual([s.connectionRename, s.connectionNarrow, s.connectionRevoke]);
    // One slot, and none: nothing narrower.
    expect(offered(1)).toEqual([s.connectionRename, s.connectionRevoke]);
    expect(offered(2)).toEqual([s.connectionRename, s.connectionRevoke]);
    // Revoked.
    expect(offered(3)).toEqual([]);
  });
});

it("states in both languages that the viewer's own views are not listed", () => {
  expect(getStrings("en").readsSelfNotice).toBe(
    "Does not include your own views in the web viewer.",
  );
  expect(getStrings("zh-CN").readsSelfNotice).toBe("这里不含你自己在查看器里的查看。");
});

it("asks for the reads and the connections with the filters given", async () => {
  const urls: string[] = [];
  const client = new WebClient({
    fetch: async (url) => {
      urls.push(String(url));
      return new Response("{}", { headers: { "content-type": "application/json" } });
    },
  });
  await client.listReads({ connection: "ci_1", slot: "ledger", limit: 50, cursor: "cur_1" });
  await client.listConnections({ include_revoked: true });
  expect(urls).toEqual([
    "/web/reads?connection=ci_1&slot=ledger&limit=50&cursor=cur_1",
    "/web/connections?include_revoked=true",
  ]);
});

describe("everyPage", () => {
  const pages: Record<string, CursorPage> = {
    first: { total: 3, next_cursor: "b" },
    b: { total: 3, next_cursor: "c" },
    c: { total: 3 },
  };

  it("reads on until no page follows", async () => {
    const got: CursorPage[] = [];
    await everyPage(
      async (c) => pages[c ?? "first"] as CursorPage,
      (p) => got.push(p),
    );
    expect(got).toEqual([pages["first"], pages["b"], pages["c"]]);
  });

  it("fails when a later page does, with the earlier ones given", async () => {
    const got: CursorPage[] = [];
    const read = async (c: string | undefined) => {
      if (c === "b") throw new Error("gone");
      return pages[c ?? "first"] as CursorPage;
    };
    await expect(everyPage(read, (p) => got.push(p))).rejects.toThrow("gone");
    expect(got).toEqual([pages["first"]]);
  });
});

describe("loadCursorPage", () => {
  const record = () => {
    const log: string[] = [];
    return {
      log,
      handlers: {
        onStart: (append: boolean) => log.push(`start ${append}`),
        onSuccess: (p: CursorPage, append: boolean) => log.push(`page ${p.total} ${append}`),
        onUnauthorized: () => log.push("signed out"),
        onError: (m: string) => log.push(`error ${m}`),
        onFinally: () => log.push("end"),
      },
    };
  };

  it("drops the answer of a load another filter replaced", async () => {
    const gate = new RequestGate();
    const { log, handlers } = record();
    let answer: (p: CursorPage) => void = () => {};
    const slow = new Promise<CursorPage>((r) => {
      answer = r;
    });
    const first = loadCursorPage(gate, "a", () => slow, undefined, handlers);
    await loadCursorPage(gate, "b", async () => ({ total: 2 }), undefined, handlers);
    answer({ total: 1 });
    await first;
    expect(log).toEqual(["start false", "start false", "page 2 false", "end"]);
  });

  it("goes to the sign-in on a 401, and gives any other error as text", async () => {
    const { log, handlers } = record();
    const gate = new RequestGate();
    const fail = (e: Error) => () => Promise.reject(e);
    const body = (code: string) => ({ error: { code, message: code } }) as never;
    await loadCursorPage(gate, "", fail(new WebError(401, body("unauthenticated"))), "c", handlers);
    await loadCursorPage(gate, "", fail(new WebError(400, body("handle_expired"))), "c", handlers);
    expect(log.slice(0, 3)).toEqual(["start true", "signed out", "end"]);
    expect(log[4]).toContain("handle_expired");
  });
});
