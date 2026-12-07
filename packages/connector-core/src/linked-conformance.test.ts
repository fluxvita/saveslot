// connector-core as a provider of linked tables, checked by the provider interface's conformance kit
// (@fluxvita/saveslot-contract/linked-provider): every case, as saveslot would call it, over the
// handler a host mounts. Fictional data.

import { checkLinkedProvider } from "@fluxvita/saveslot-contract/linked-provider";
import { expect, it } from "vitest";
import { createConnectorCore } from "./index.ts";
import { call, KEY, testDb, write } from "./testing/core.fixture.ts";

const SERVICE_KEY = "conformance-service-key";

it("passes every case of the provider interface's conformance kit", async () => {
  const pg = await testDb();
  const now = new Date("2026-12-01T08:00:00Z");
  const core = createConnectorCore({
    database: pg.database,
    key: KEY,
    saveslot: {
      baseUrl: "http://saveslot.invalid/",
      fetch: () => Promise.reject(new Error("no service in this test")),
    },
    now: () => now,
    linked: { key: SERVICE_KEY },
  });
  await core.migrate();
  const { token, connection } = await core.connect({
    account: "acc_ada",
    source: "wearable",
    installation: "inst_watch",
    label: "Watch",
  });
  const made = await call(core, "POST", "/v1/drafts", {
    token,
    body: {
      document: {
        slot: "body",
        base_version: null,
        timezone: "Asia/Shanghai",
        tables: [
          {
            name: "heart_rate",
            kind: "base",
            description: "Heart rate",
            time: { type: "event", field: "measured_at" },
            fields: [
              { name: "record_id", type: "text", required: true },
              { name: "measured_at", type: "zoned_datetime", required: true },
              { name: "bpm", type: "integer" },
              {
                name: "kg",
                type: "quantity",
                unit: "kg",
                precision: { scale: 1, rounding: "half_up" },
              },
              { name: "spent", type: "quantity", unit: "CNY" },
              { name: "mood", type: "enum", values: ["ok", "good"] },
            ],
            external_key: ["record_id"],
          },
          {
            name: "weight",
            kind: "base",
            description: "Weight",
            time: { type: "event", field: "day" },
            fields: [
              { name: "record_id", type: "text", required: true },
              { name: "day", type: "date", required: true },
              { name: "fat", type: "decimal" },
            ],
            external_key: ["record_id"],
          },
        ],
      },
    },
  });
  expect(made.status).toBe(200);
  await write(
    core,
    token,
    [0, 1, 2].map((i) => ({
      intent: "update",
      table: "body.heart_rate",
      external_key: { record_id: `r${i}` },
      set: {
        measured_at: `2026-11-30 2${i}:00:00`,
        bpm: 60 + i,
        // In grams: given in the field's kilograms.
        kg: { value: 61_250 + i, unit: "g" },
        spent: { value: "12.5", unit: "CNY" },
        mood: "ok",
      },
    })),
  );
  const sa = connection.sourceAccount;
  const cases = await checkLinkedProvider({
    url: "http://provider.local/linked/",
    key: SERVICE_KEY,
    fetch: (input, init) => core.linked.handle(new Request(String(input), init)),
    scenario: {
      tenant: "acc_ada",
      caller: { principal: "u_ada", kind: "user", all_slots: true },
      slot: "fitness",
      target: `cc1:${sa}/body/heart_rate`,
      missingTarget: `cc1:${sa}/body/nothing`,
      range: { from: "2026-11-30T00:00:00+08:00", to: "2026-12-01T00:00:00+08:00" },
      channel: sa,
      missingChannel: "sa_nothing",
    },
  });
  expect(cases.filter((c) => c.problems.length > 0)).toEqual([]);
  expect(cases.length).toBeGreaterThanOrEqual(12);
});
