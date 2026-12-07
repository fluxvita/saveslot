// A provider of linked tables over HTTP that keeps to the interface (interface version 1), on a
// local port: a watch channel with one table, sleep, and a scale channel not connected. The
// conformance kit passes it; each defect it can be given breaks one thing the kit checks, so that
// the kit is seen to catch it. Fictional names and values.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { ConformanceScenario } from "./conformance.ts";

export type FakeDefect =
  /** Answers without looking at the key. */
  | "no_key_check"
  /** Answers a call it does not have with 200. */
  | "unknown_call_ok"
  /** Leaves `channel_tables` out of its capabilities. */
  | "missing_call"
  /** Gives more rows than asked for. */
  | "extra_rows"
  /** Gives the rows outside the range too. */
  | "outside_range"
  /** Writes an integer field's value as a JSON number. */
  | "number_value"
  /** Serves any structure version asked for. */
  | "any_version"
  /** Resolves a target it does not have. */
  | "resolves_anything"
  /** An enum without its values. */
  | "enum_without_values"
  /** A member the interface does not have in an answer. */
  | "extra_member"
  /** Reads a target it does not have as one with no rows. */
  | "missing_target_rows"
  /** Checks the key on `capabilities` only, answering the other calls without one. */
  | "capabilities_key_only"
  /** Gives a row whose time is null, as though it were in the range. */
  | "null_time_row"
  /** Gives every field whatever `fields` asks for. */
  | "ignores_fields"
  /** Leaves a target it does not have out of a catalog answer. */
  | "catalog_drops_target"
  /** Answers a read of one field with rows that have none. */
  | "empty_subset_rows"
  /** Cuts an answer at the limit without saying it is cut. */
  | "no_truncated_mark"
  /** Compares only the key's characters but the last, so a key one character off passes. */
  | "key_compared_in_part";

const TENANT = "tn_FAKEPROVIDERTENANT000000";
const VERSION = "2";
const RESOLUTION = {
  fields: [
    { name: "start_at", type: "zoned_datetime", description: "when the night began" },
    { name: "minutes", type: "quantity", unit: "min", scale: 0, description: "how long" },
    { name: "wakings", type: "integer", description: "times woken" },
    { name: "stage", type: "enum", values: ["light", "deep"], description: "the deepest stage" },
  ],
  time: { type: "event", field: "start_at" },
  structure_version: VERSION,
  default_window_hours: 720,
};
const ROWS = [
  {
    start_at: "2026-11-01T23:10:00+08:00[Asia/Shanghai]",
    minutes: { value: "400", unit: "min" },
    wakings: "1",
    stage: "deep",
  },
  {
    start_at: "2026-12-01T23:00:00+08:00[Asia/Shanghai]",
    minutes: { value: "420", unit: "min" },
    wakings: "2",
    stage: "deep",
  },
  {
    start_at: "2026-12-02T23:30:00+08:00[Asia/Shanghai]",
    minutes: { value: "380", unit: "min" },
    wakings: "0",
    stage: "light",
  },
  {
    start_at: "2026-12-03T22:45:00+08:00[Asia/Shanghai]",
    minutes: null,
    wakings: "3",
    stage: "light",
  },
];

/** The scenario this provider is set up for. */
export const FAKE_SCENARIO: ConformanceScenario = {
  tenant: TENANT,
  caller: { principal: `u_${"1".repeat(26)}`, kind: "user", all_slots: true },
  target: "watch/sleep",
  missingTarget: "watch/no-such-table",
  range: { from: "2026-12-01T00:00:00+08:00", to: "2026-12-04T00:00:00+08:00" },
  channel: "ch_watch",
  missingChannel: "ch_no_such_channel",
};

const instant = (s: string) => Date.parse(s.replace(/\[[^\]]*\]$/, ""));

export interface FakeProvider {
  readonly url: string;
  readonly key: string;
  readonly scenario: ConformanceScenario;
  /** The requests it got: method, path, body. */
  readonly got: { method: string; path: string; body: unknown }[];
  close(): Promise<void>;
}

export async function fakeLinkedProvider(
  o: { readonly key?: string; readonly defects?: readonly FakeDefect[] } = {},
): Promise<FakeProvider> {
  const key = o.key ?? "fake-provider-key";
  const has = (d: FakeDefect) => o.defects?.includes(d) === true;
  const got: FakeProvider["got"] = [];
  const resolution = has("enum_without_values")
    ? {
        ...RESOLUTION,
        fields: RESOLUTION.fields.map((f) =>
          f.type === "enum" ? { name: f.name, type: f.type, description: f.description } : f,
        ),
      }
    : RESOLUTION;
  const answer = (b: Record<string, unknown>) => (has("extra_member") ? { ...b, extra: 1 } : b);

  function handle(method: string, path: string, body: Record<string, unknown>) {
    switch (`${method} ${path}`) {
      case "GET capabilities":
        return {
          interface_versions: [1],
          calls: [
            "resolve",
            "read",
            "catalog",
            "channels",
            ...(has("missing_call") ? [] : ["channel_tables"]),
          ],
        };
      case "POST resolve":
        if (body["target"] !== FAKE_SCENARIO.target && !has("resolves_anything"))
          return answer({ outcome: "not_found" });
        return answer({ outcome: "resolved", resolution });
      case "POST read": {
        if (body["target"] !== FAKE_SCENARIO.target)
          return answer(
            has("missing_target_rows")
              ? { outcome: "rows", rows: [] }
              : { outcome: "target_not_found" },
          );
        if (body["structure_version"] !== VERSION && !has("any_version"))
          return answer({ outcome: "structure_unavailable", current_version: VERSION });
        const range = (body["range"] ?? {}) as { from?: string; to?: string };
        const limits = body["limits"] as { rows: number; bytes: number };
        const fields = new Set(body["fields"] as string[]);
        const inRange = ROWS.filter((r) => {
          if (has("outside_range")) return true;
          const t = instant(r.start_at);
          return (
            (range.from === undefined || t >= instant(range.from)) &&
            (range.to === undefined || t < instant(range.to))
          );
        });
        const withNull: Record<string, unknown>[] = has("null_time_row")
          ? [...inRange, { ...(inRange[0] ?? ROWS[1]), start_at: null }]
          : inRange;
        const shaped = withNull.map((r) =>
          has("empty_subset_rows") && fields.size === 1
            ? {}
            : Object.fromEntries(
                Object.entries(r)
                  .filter(([k]) => has("ignores_fields") || fields.has(k))
                  .map(([k, v]) => [k, has("number_value") && k === "wakings" ? Number(v) : v]),
              ),
        );
        let rows = shaped.slice(0, has("extra_rows") ? limits.rows + 1 : limits.rows);
        let truncated: "rows" | "bytes" | undefined =
          rows.length < shaped.length ? "rows" : undefined;
        // Within `limits.bytes`: rows dropped from the end until the rows fit.
        while (rows.length > 0 && JSON.stringify(rows).length > limits.bytes) {
          rows = rows.slice(0, -1);
          truncated = "bytes";
        }
        return answer({
          outcome: "rows",
          rows,
          ...(truncated !== undefined && !has("no_truncated_mark") ? { truncated } : {}),
        });
      }
      case "POST channels":
        return answer({
          outcome: "channels",
          channels: [
            {
              channel: "ch_watch",
              name: "Watch",
              connected: true,
              last_sync: "2026-12-07T04:00:00+08:00",
              tables: ["sleep"],
            },
            {
              channel: "ch_scale",
              name: "Scale",
              connected: false,
              connect_at: "https://provider.example/connect/scale",
              tables: ["weight"],
            },
          ],
        });
      case "POST catalog": {
        const targets = (body["targets"] ?? []) as { target: string }[];
        return answer({
          outcome: "catalog",
          entries: targets.flatMap((t): Record<string, unknown>[] =>
            t.target === FAKE_SCENARIO.target
              ? [
                  {
                    target: t.target,
                    rows: ROWS.length,
                    earliest: ROWS[0]?.start_at.replace(/\[.*\]$/, ""),
                    latest: ROWS.at(-1)?.start_at.replace(/\[.*\]$/, ""),
                  },
                ]
              : has("catalog_drops_target")
                ? []
                : [{ target: t.target, unavailable: true }],
          ),
        });
      }
      case "POST channel_tables":
        if (body["channel"] !== FAKE_SCENARIO.channel) return answer({ outcome: "not_found" });
        return answer({
          outcome: "tables",
          tables: [{ table: "sleep", target: FAKE_SCENARIO.target, ...resolution }],
        });
      default:
        return undefined;
    }
  }

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
    });
    req.on("end", () => {
      const path = (req.url ?? "").replace(/^\/+/, "");
      let body: unknown;
      try {
        body = raw === "" ? undefined : JSON.parse(raw);
      } catch {
        body = undefined;
      }
      got.push({ method: req.method ?? "", path, body });
      const send = (status: number, b?: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(b === undefined ? "" : JSON.stringify(b));
      };
      const checked =
        !has("no_key_check") && (!has("capabilities_key_only") || path === "capabilities");
      const given = req.headers.authorization ?? "";
      const keyOk = has("key_compared_in_part")
        ? given.slice(0, -1) === `Bearer ${key}`.slice(0, -1) && given.length >= key.length + 6
        : given === `Bearer ${key}`;
      if (checked && !keyOk) return send(401);
      const out = handle(req.method ?? "", path, (body ?? {}) as Record<string, unknown>);
      if (out === undefined) return has("unknown_call_ok") ? send(200, {}) : send(404);
      send(200, out);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    key,
    scenario: FAKE_SCENARIO,
    got,
    close: async () => {
      server.closeAllConnections();
      await new Promise((ok) => server.close(ok));
    },
  };
}
