// The variants' provider of linked tables (./linked-provider.ts): it keeps to the interface, as
// the conformance kit checks it, for a fixture like 5m's; and a fixture it cannot serve is
// reported with where.

import { checkLinkedProvider } from "@fluxvita/saveslot-contract/linked-provider";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type LinkedFixture,
  linkedProblems,
  type RunningProvider,
  startLinkedProvider,
} from "./linked-provider.ts";

const PHONE: LinkedFixture = {
  channels: [
    {
      channel: "ch_phone",
      name: "Phone health",
      connected: true,
      last_sync: "2026-11-10T08:00:00+08:00",
      tables: [
        {
          table: "sleep_sessions",
          target: "phone/sleep_sessions",
          fields: [
            { name: "start_at", type: "zoned_datetime", description: "when the session began" },
            { name: "duration", type: "quantity", unit: "min", scale: 0, description: "how long" },
          ],
          time: { type: "event", field: "start_at" },
          structure_version: "1",
          default_window_hours: 720,
          rows: [
            {
              start_at: "2026-11-07T23:10:00+08:00[Asia/Shanghai]",
              duration: { value: "410", unit: "min" },
            },
            {
              start_at: "2026-11-08T23:40:00+08:00[Asia/Shanghai]",
              duration: { value: "380", unit: "min" },
            },
            {
              start_at: "2026-11-09T22:55:00+08:00[Asia/Shanghai]",
              duration: { value: "445", unit: "min" },
            },
          ],
        },
        {
          table: "resting_heart_rate",
          target: "phone/resting_heart_rate",
          fields: [
            { name: "measured_at", type: "zoned_datetime", description: "when it was measured" },
            {
              name: "rate",
              type: "quantity",
              unit: "/min",
              scale: 0,
              description: "beats a minute",
            },
          ],
          time: { type: "event", field: "measured_at" },
          structure_version: "1",
          rows: [
            {
              measured_at: "2026-11-08T07:00:00+08:00[Asia/Shanghai]",
              rate: { value: "58", unit: "/min" },
            },
            {
              measured_at: "2026-11-09T07:00:00+08:00[Asia/Shanghai]",
              rate: { value: "61", unit: "/min" },
            },
          ],
        },
      ],
    },
    {
      channel: "ch_scale",
      name: "Scale",
      connected: false,
      connect_at: "https://provider.example/connect/scale",
      tables: [
        {
          table: "weight",
          target: "scale/weight",
          fields: [{ name: "kg", type: "decimal", scale: 1, description: "weight" }],
          time: { type: "timeless" },
          structure_version: "1",
          rows: [],
        },
      ],
    },
  ],
};

let p: RunningProvider;
beforeAll(async () => {
  p = await startLinkedProvider(PHONE, "eval-key");
});
afterAll(async () => {
  await p.close();
});

describe("the variants' provider of linked tables", () => {
  it("passes the conformance kit", async () => {
    const cases = await checkLinkedProvider({
      url: p.url,
      key: p.key,
      scenario: {
        tenant: "tn_EVALPROVIDERTENANT0000000",
        caller: { principal: `u_${"1".repeat(26)}`, kind: "connection", all_slots: true },
        slot: "health",
        target: "phone/sleep_sessions",
        missingTarget: "phone/no_such_table",
        range: { from: "2026-11-07T00:00:00+08:00", to: "2026-11-10T00:00:00+08:00" },
        channel: "ch_phone",
        missingChannel: "ch_no_such_channel",
      },
    });
    expect(cases.filter((c) => c.problems.length > 0)).toEqual([]);
    expect(cases.length).toBeGreaterThan(5);
  });

  it("serves no table of a channel not connected", async () => {
    const r = await fetch(`${p.url}/resolve`, {
      method: "POST",
      headers: { authorization: "Bearer eval-key", "content-type": "application/json" },
      body: JSON.stringify({ target: "scale/weight" }),
    });
    expect(await r.json()).toEqual({ outcome: "not_found" });
  });

  it("is usable as the fixture gives it, and reports a fixture it cannot serve, with where", () => {
    expect(linkedProblems(PHONE)).toEqual([]);
    expect(linkedProblems({})).toEqual([
      "fixture.linked: channels, a list of at least one channel",
    ]);
    const [phone] = PHONE.channels;
    const [sleep] = phone?.tables ?? [];
    expect(
      linkedProblems({
        channels: [
          {
            ...phone,
            connected: "yes",
            tables: [{ ...sleep, time: { type: "event", field: "nope" } }, sleep],
          },
          { channel: "ch_x", name: "X", connected: false, tables: [] },
        ],
      }),
    ).toEqual([
      "fixture.linked.channels[0].connected: true or false",
      "fixture.linked.channels[0].tables[0].time: { type: timeless }, or { type: event, field: <one of its fields> }",
      "fixture.linked.channels[0].tables[1].target: given twice",
      "fixture.linked.channels[1].connect_at: where to connect it, as it is not connected",
      "fixture.linked.channels[1].tables: a list of at least one table",
    ]);
  });
});
