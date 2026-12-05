// What a connector says its tables and fields are called in people's languages: kept with its
// layout, given to the host by `sources()` and `records()`, refused when not names by language tag,
// and picked for a language by `displayName`.

import { beforeEach, describe, expect, it } from "vitest";
import { commonFields } from "../../connector-ts/src/index.ts";
import { type ConnectorCore, displayName } from "./index.ts";
import {
  call,
  connected,
  layoutDocument,
  newCore,
  sleepTable,
  write,
} from "./testing/core.fixture.ts";

let core: ConnectorCore;

beforeEach(async () => {
  ({ core } = await newCore());
});

/** The sleep table, its table and two of its fields named in English and Chinese. */
const labelledSleep = () => {
  const t = sleepTable();
  return {
    ...t,
    labels: { en: "Sleep", "zh-CN": "睡眠" },
    fields: t.fields.map((f) =>
      f.name === "minutes"
        ? { ...f, labels: { en: "Minutes asleep", "zh-CN": "睡眠时长" } }
        : f.name === "app"
          ? { ...f, labels: { en: "App", "zh-Hant": "來源應用程式" } }
          : f,
    ),
  };
};

/** A connection of `acc_ada` whose layout is the labelled sleep table. */
async function labelled(): Promise<{ token: string; sourceAccount: string }> {
  const { token, connection } = await core.connect({
    account: "acc_ada",
    source: "health-connect",
    installation: "inst_pixel",
    label: "Pixel 9a",
  });
  const made = await call(core, "POST", "/v1/drafts", {
    token,
    body: layoutDocument("health", [labelledSleep()]),
  });
  expect(made.status).toBe(200);
  return { token, sourceAccount: connection.sourceAccount };
}

describe("labels", () => {
  it("are kept with the layout and given by sources()", async () => {
    await labelled();
    const [source] = await core.sources("acc_ada");
    const [table] = source?.layouts[0]?.tables ?? [];
    expect(table?.labels).toEqual({ en: "Sleep", "zh-CN": "睡眠" });
    expect(table?.fields.find((f) => f.name === "minutes")?.labels).toEqual({
      en: "Minutes asleep",
      "zh-CN": "睡眠时长",
    });
    expect(table?.fields.find((f) => f.name === "record_id")?.labels).toBeUndefined();
  });

  it("come with a page of records, with the table", async () => {
    const { token, sourceAccount } = await labelled();
    await write(core, token, [
      {
        intent: "update",
        table: "health.sleep",
        external_key: { record_id: "n1" },
        set: { started_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]", minutes: 420 },
      },
    ]);
    const page = await core.records("acc_ada", sourceAccount, { slot: "health", table: "sleep" });
    expect(page.table.labels).toEqual({ en: "Sleep", "zh-CN": "睡眠" });
    const names = Object.fromEntries(
      page.table.fields.map((f) => [f.name, displayName(f, "zh-CN")]),
    );
    expect(names).toEqual({
      record_id: "The store's ID",
      started_at: "When it started",
      minutes: "睡眠时长",
      app: "App",
    });
  });

  it("are not needed: a layout without them is the same as before", async () => {
    const { sourceAccount } = await connected(core);
    const page = await core.records("acc_ada", sourceAccount, { slot: "health", table: "sleep" });
    expect(page.table).toEqual(sleepTable());
    expect(displayName(page.table, "zh-CN")).toBe("One night's sleep");
  });

  it.each([
    ["not an object", ["Sleep"], "document/tables/0/labels"],
    ["under a key that is not a language tag", { "en US": "Sleep" }, "document/tables/0/labels"],
    ["empty", { en: " " }, "document/tables/0/labels"],
    ["too long", { en: "x".repeat(201) }, "document/tables/0/labels"],
    ["not text", { en: 7 }, "document/tables/0/labels"],
  ])("are refused on a table when %s", async (_, labels, param) => {
    const { token } = await core.connect({
      account: "acc_ada",
      source: "health-connect",
      installation: "inst_pixel",
      label: "Pixel 9a",
    });
    const r = await call(core, "POST", "/v1/drafts", {
      token,
      body: layoutDocument("health", [{ ...sleepTable(), labels }]),
    });
    expect(r).toMatchObject({
      status: 400,
      body: { error: { code: "invalid_argument", reason: "malformed", param } },
    });
  });

  it("are refused on a field that is not names by language tag", async () => {
    const { token } = await core.connect({
      account: "acc_ada",
      source: "health-connect",
      installation: "inst_pixel",
      label: "Pixel 9a",
    });
    const t = sleepTable();
    const r = await call(core, "POST", "/v1/drafts", {
      token,
      body: layoutDocument("health", [
        { ...t, fields: t.fields.map((f, i) => (i === 2 ? { ...f, labels: { "": "x" } } : f)) },
      ]),
    });
    expect(r).toMatchObject({
      status: 400,
      body: { error: { reason: "malformed", param: "document/tables/0/fields/2/labels" } },
    });
    expect(await core.sources("acc_ada")).toMatchObject([{ layouts: [] }]);
  });
});

describe("displayName", () => {
  const field = {
    name: "kg",
    description: "Body weight",
    labels: { en: "Weight", "zh-CN": "体重", zh: "体重（中文）", "zh-Hant": "體重" },
  };

  it("takes the language's label, then a shorter form of its tag, then en", () => {
    expect(displayName(field, "zh-CN")).toBe("体重");
    expect(displayName(field, "zh-cn")).toBe("体重");
    expect(displayName(field, "zh-Hant-TW")).toBe("體重");
    expect(displayName(field, "zh-SG")).toBe("体重（中文）");
    expect(displayName(field, "fr")).toBe("Weight");
    expect(displayName(field, "en-GB")).toBe("Weight");
  });

  it("finds a label by region when the tag gives a script, as phones give it", () => {
    // The connector SDK's common fields give en, zh-CN and zh-TW.
    const start = commonFields.startAt;
    expect(displayName(start, "zh-Hans-CN")).toBe("开始时间");
    expect(displayName(start, "zh-Hans")).toBe("开始时间");
    expect(displayName(start, "zh-Hans-SG")).toBe("开始时间");
    expect(displayName(start, "zh-SG")).toBe("开始时间");
    expect(displayName(start, "zh-Hant-TW")).toBe("開始時間");
    expect(displayName(start, "zh-Hant")).toBe("開始時間");
    expect(displayName(start, "zh-Hant-HK")).toBe("開始時間");
    expect(displayName(start, "zh-HK")).toBe("開始時間");
    expect(displayName(commonFields.device, "ZH-hans-cn")).toBe("设备");
  });

  it("takes the region of the tag before the script's usual one, and the script a region writes", () => {
    const field = {
      name: "kg",
      labels: { en: "Weight", "zh-TW": "體重", "zh-HK": "體重（香港）" },
    };
    expect(displayName(field, "zh-Hant-HK")).toBe("體重（香港）");
    expect(displayName(field, "zh-Hant-MO")).toBe("體重");
    expect(displayName({ name: "kg", labels: { "zh-Hant": "體重" } }, "zh-TW")).toBe("體重");
    expect(displayName({ name: "kg", labels: { "zh-HK": "體重" } }, "zh-Hant-MO")).toBe("體重");
    // Another script is another writing: not taken for it.
    expect(displayName({ name: "kg", labels: { "zh-TW": "體重" } }, "zh-Hans-CN")).toBe("kg");
  });

  it("falls back to the description, then the name", () => {
    expect(displayName({ ...field, labels: { "zh-CN": "体重" } }, "fr")).toBe("Body weight");
    expect(displayName({ name: "kg" }, "zh-CN")).toBe("kg");
    expect(displayName({ name: "kg", description: "" }, "zh-CN")).toBe("kg");
  });
});
