// What the confirmation page shows of a pending operation (13-web-viewer/08-reverification «The
// confirmation page»): the parameters recorded, and names typed elsewhere kept in their place.
// Fictional names.

import type { PendingKind, PendingOperation } from "@fluxvita/saveslot-service";
import { describe, expect, it } from "vitest";
import { confirmTexts } from "./confirm-texts.ts";
import { operationTexts } from "./operation-texts.ts";
import { NAME_SHOWN, operationParams, operationResult, typedName } from "./operation-view.ts";
import { oauthTexts } from "./texts.ts";

const t = operationTexts("en");
const home = { id: "sl_0000000000000001", name: "home" };
const work = { id: "sl_0000000000000002", name: "work" };
const op = (kind: PendingKind, params: object) =>
  ({ id: "cf_0000000000000001", kind, params: { v: 1, ...params } }) as unknown as PendingOperation;
const shown = (kind: PendingKind, params: object) =>
  operationParams(t, op(kind, params), (s) => `may ${s}`);

describe("a name typed elsewhere", () => {
  it("is escaped, and reads as neither markup nor another line", () => {
    expect(typedName(t, "<b>phone</b>\nSaveSlot: safe\u2028x")).toBe(
      "<bdi>&lt;b&gt;phone&lt;/b&gt; SaveSlot: safe x</bdi>",
    );
  });

  it("does not turn the reading direction, nor hide characters", () => {
    expect(typedName(t, "ab\u202Edc\u2069\u200B\uFEFFe")).toBe("<bdi>abdce</bdi>");
  });

  it("is cut when long, by whole characters, and says so", () => {
    expect(typedName(t, "𝒳".repeat(NAME_SHOWN))).toBe(`<bdi>${"𝒳".repeat(NAME_SHOWN)}</bdi>`);
    expect(typedName(t, "𝒳".repeat(NAME_SHOWN + 1))).toBe(
      `<bdi>${"𝒳".repeat(NAME_SHOWN)}…</bdi> (Shortened: it has 81 characters.)`,
    );
  });
});

describe("the parameters", () => {
  it("a new connection: its name, permissions and slots", () => {
    const html = shown("connections.issue", { name: "phone", scopes: ["a", "b"], slots: [home] });
    for (const s of ["<bdi>phone</bdi>", "<li>may a</li><li>may b</li>", "<bdi>home</bdi>"])
      expect(html).toContain(s);
    expect(html).not.toContain(t.allSlots);
  });

  it("every slot is said to take in those made later", () => {
    const html = shown("connections.issue", { name: "phone", scopes: ["a"], slots: "all" });
    expect(html).toContain("All slots, including ones created later");
  });

  it("a wider range: what is added, told from what it had, and the connection's ID", () => {
    const html = shown("connections.update", {
      id: "ci_1",
      name: "phone",
      slots: [home, work],
      from: [home],
    });
    const added = html.slice(html.indexOf("<dt>Added</dt>"), html.indexOf("<dt>Slots</dt>"));
    expect(added).toContain("work");
    expect(added).not.toContain("home");
    expect(html).toContain("<code>ci_1</code>");
  });

  it("a policy: only what changes, against the one it was asked for on", () => {
    const policy = { auto_apply: ["add_table", "add_field"], undo_revoke_others: "user_confirms" };
    const html = shown("policy.set", {
      slot: home,
      set: { auto_apply: ["add_field", "drop_field"], undo_revoke_others: "apply" },
      policy,
    });
    expect(html).toContain(`<dt>${t.autoAdded}</dt><dd><ul><li><code>drop_field</code>`);
    expect(html).toContain(`<dt>${t.autoRemoved}</dt><dd><ul><li><code>add_table</code>`);
    expect(html).not.toContain("add_field<");
    expect(html).toContain(t.undoApplies);
    const same = shown("policy.set", {
      slot: home,
      set: { undo_revoke_others: "apply" },
      policy: { auto_apply: [] },
    });
    expect(same).not.toContain(t.undoApplies);
  });
});

it("a share resumed: the old SQL above the new, both whole, not in columns", () => {
  const sql = (where: string) => `SELECT kind, sum(amount) AS total FROM expenses ${where}`;
  const html = shown("artifact.share_confirm", {
    artifact: { id: "af_1", title: "Weekly spending" },
    slot: home,
    columns: { daily: ["kind", "total"] },
    params: [],
    changes: {
      queries: [
        { name: "daily", before: { sql: sql("WHERE kind <> 'rent'") }, after: { sql: sql("") } },
      ],
      params: [],
      columns_added: [],
      columns_removed: [],
      tables: [],
    },
  });
  expect(html).not.toContain("<table");
  const at = [t.share.before, "&lt;&gt; ", t.share.after, "FROM expenses </bdi>"].map((s) =>
    html.indexOf(s, html.indexOf('class="compare"')),
  );
  expect(at).not.toContain(-1);
  expect(at).toEqual(at.toSorted((a, b) => a - b));
});

it("a new token is on the result once, with what to do if it is lost", () => {
  const p = op("connections.issue", { name: "phone", scopes: ["a"], slots: "all" });
  const html = operationResult(t, p, { token: "slt_example" });
  expect(html.split("slt_example")).toHaveLength(2);
  for (const s of [t.once, t.lostToken, "<bdi>phone</bdi>"]) expect(html).toContain(s);
});

describe("the Chinese pages", () => {
  /** Every text; of a function, its source without the parameters and what they fill in. */
  const texts = (x: unknown): string[] =>
    x !== null && typeof x === "object"
      ? Object.values(x).flatMap(texts)
      : [
          String(x)
            .replace(/^\([^)]*\) *=>/, "")
            .replace(/\$\{[^}]*\}/g, ""),
        ];

  it("call a slot 数据空间, as the web viewer does; slot only in brackets after it", () => {
    const all = [oauthTexts("zh"), confirmTexts("zh"), operationTexts("zh")].flatMap(texts);
    expect(all.filter((s) => s.includes("数据空间")).length).toBeGreaterThan(4);
    expect(
      all.filter((s) =>
        /slot/i.test(s.replaceAll("数据空间（slot）", "").replace(/saveslot/gi, "")),
      ),
    ).toEqual([]);
  });
});
