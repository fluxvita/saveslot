// Who did something, as a page says it (docs/spec/13-web-viewer/05-browsing.md «Who did it»).

import { fileURLToPath } from "node:url";
import type {
  Actor,
  PendingListItem,
  ReadRecord,
  TimelineEntry,
} from "@fluxvita/saveslot-contract";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ViewerLocale } from "./i18n.ts";

type Fn = (props: never) => ReactElement;
let server: ViteDevServer;
// All from the one server: the context of the pages is the one the test provides.
let hook: typeof import("./hooks/useWho.ts");
let TimelineEntryCard: Fn;
let PendingListRow: Fn;
let ReadRow: Fn;

beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
    logLevel: "error",
  });
  const load = async (path: string) => (await server.ssrLoadModule(path)) as Record<string, Fn>;
  hook = (await server.ssrLoadModule("/src/hooks/useWho.ts")) as typeof hook;
  TimelineEntryCard = (await load("/src/components/RowDetailPage.tsx"))["TimelineEntryCard"] as Fn;
  PendingListRow = (await load("/src/components/PendingListPage.tsx"))["PendingListRow"] as Fn;
  ReadRow = (await load("/src/components/ReadsPage.tsx"))["ReadRow"] as Fn;
}, 60_000);
afterAll(() => server?.close());

const element = (of: Fn, props: object) => createElement(of as (p: object) => ReactElement, props);

const ME = `u_${"1".repeat(26)}`;
const OTHER = `u_${"2".repeat(26)}`;
/** As the service gives a user who filled in no name: the ID in its place. */
const me: Actor = { kind: "user", id: ME, name: ME };
const other: Actor = { kind: "user", id: OTHER, name: OTHER };
const agent: Actor = { kind: "connection", id: `cn_${"3".repeat(16)}`, name: "Desktop assistant" };

const shown = (page: ReactElement, signedIn: string | undefined = ME): string =>
  renderToStaticMarkup(createElement(hook.Me.Provider, { value: signedIn }, page));

function Said(p: { readonly actor: Actor; readonly locale: ViewerLocale; readonly in?: "within" }) {
  return hook.useWho(p.locale)(p.actor, p.in);
}
const said = (actor: Actor, locale: ViewerLocale, within?: "within", signedIn?: string) =>
  shown(
    createElement(Said, { actor, locale, ...(within === undefined ? {} : { in: within }) }),
    signedIn,
  );

describe("who did something", () => {
  it("is you for the user signed in, by the ID, also with a name filled in", () => {
    expect(said(me, "en")).toBe("You");
    expect(said(me, "en", "within")).toBe("you");
    expect(said(me, "zh-CN")).toBe("你");
    expect(said({ ...me, name: "alex" }, "en")).toBe("You");
  });

  it("is the name given for anyone else, one with the same name included", () => {
    expect(said(other, "en")).toBe(OTHER);
    expect(said({ ...other, name: ME }, "en")).toBe(ME);
    expect(said(agent, "zh-CN")).toBe("Desktop assistant");
    expect(said({ kind: "system", id: "system", name: "system" }, "en")).toBe("system");
    expect(said(me, "en", undefined, OTHER)).toBe(ME);
  });

  it("is said so in a record's history, in the pending items and in the read audit", () => {
    const history = (actor: Actor) =>
      element(TimelineEntryCard, {
        entry: {
          seq: 14,
          recorded_at: "2026-12-14T08:00:00Z",
          actor,
          intent: "correct",
          fields: {},
        } as TimelineEntry,
        fieldMap: new Map(),
        timeZone: "UTC",
        locale: "en",
        onInspectSeq: () => {},
        onOpenSource: () => {},
      });
    const pending = (actor: Actor) =>
      element(PendingListRow, {
        item: {
          id: "pi_1",
          type: "conflict",
          status: "open",
          slot: "health",
          reason: "same_rank",
          opened_by: actor,
          opened_at: "2026-12-14T08:00:00Z",
        } as unknown as PendingListItem,
        locale: "en",
        onOpenItem: () => {},
      });
    const read = (actor: Actor) =>
      element(ReadRow, {
        read: {
          read: "rd_1",
          actor,
          at: "2026-12-14T08:00:00Z",
          seq: 14,
          operation: "query",
        } as unknown as ReadRecord,
        locale: "en",
      });
    for (const page of [history, pending, read]) {
      const mine = shown(page(me));
      expect(mine).toMatch(/>You\b/);
      expect(mine).not.toContain(ME);
      expect(shown(page(agent))).toContain("Desktop assistant");
    }
  });
});
