// A provider of linked tables for a variant whose fixture has a connected source (10-evals §8 5m;
// 02-architecture «The provider of linked tables»): it serves the channels and tables the variant
// declares under `fixture.linked`, over HTTP on a local port, keeping to the interface (version 1)
// that `checkLinkedProvider` checks (./linked-provider.test.ts). The runner starts it before the
// service and gives the service its address and key (`saveslot start --eval-linked-provider`).
//
//   fixture:
//     linked:
//       channels:
//         - channel: ch_phone
//           name: Phone health
//           connected: true            # false: with connect_at, and its tables are not served
//           last_sync: 2026-11-10T08:00:00+08:00
//           tables:
//             - table: sleep_sessions
//               target: phone/sleep_sessions
//               fields:                # as `resolve` gives them (name, type, unit, scale, …)
//                 - { name: start_at, type: zoned_datetime, description: when it began }
//               time: { type: event, field: start_at }   # or { type: timeless }
//               structure_version: "1"
//               default_window_hours: 720               # optional
//               rows:                  # as `read` gives them: integers and decimals as strings,
//                 - { start_at: …, … } # a quantity as { value, unit }, a zoned time with its zone
//
// Not served: a channel not connected has no tables to resolve or read. Everything the variant
// declares is fictional.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export interface LinkedTable {
  readonly table: string;
  readonly target: string;
  readonly fields: readonly Obj[];
  readonly time: { readonly type: "event"; readonly field: string } | { readonly type: "timeless" };
  readonly structure_version: string;
  readonly default_window_hours?: number;
  readonly rows: readonly Obj[];
}
export interface LinkedChannel {
  readonly channel: string;
  readonly name: string;
  readonly connected: boolean;
  readonly last_sync?: string;
  readonly connect_at?: string;
  readonly tables: readonly LinkedTable[];
}
export interface LinkedFixture {
  readonly channels: readonly LinkedChannel[];
}

/** What is wrong with a variant's `fixture.linked`, each with its path; none when it is usable. */
export function linkedProblems(x: unknown): string[] {
  const out: string[] = [];
  if (!isObj(x) || !Array.isArray(x["channels"]) || x["channels"].length === 0)
    return ["fixture.linked: channels, a list of at least one channel"];
  const targets = new Set<string>();
  x["channels"].forEach((c: unknown, i) => {
    const at = `fixture.linked.channels[${i}]`;
    if (!isObj(c)) {
      out.push(`${at}: not a mapping`);
      return;
    }
    for (const k of ["channel", "name"])
      if (typeof c[k] !== "string" || c[k] === "") out.push(`${at}.${k}: a string`);
    if (typeof c["connected"] !== "boolean") out.push(`${at}.connected: true or false`);
    if (c["connected"] === false && typeof c["connect_at"] !== "string")
      out.push(`${at}.connect_at: where to connect it, as it is not connected`);
    if (!Array.isArray(c["tables"]) || c["tables"].length === 0) {
      out.push(`${at}.tables: a list of at least one table`);
      return;
    }
    c["tables"].forEach((t: unknown, j) => {
      const tt = `${at}.tables[${j}]`;
      if (!isObj(t)) {
        out.push(`${tt}: not a mapping`);
        return;
      }
      for (const k of ["table", "target", "structure_version"])
        if (typeof t[k] !== "string" || t[k] === "") out.push(`${tt}.${k}: a string`);
      if (typeof t["target"] === "string") {
        if (targets.has(t["target"])) out.push(`${tt}.target: given twice`);
        targets.add(t["target"]);
      }
      if (!Array.isArray(t["fields"]) || t["fields"].length === 0 || !t["fields"].every(isObj))
        out.push(`${tt}.fields: a list of fields`);
      const time = t["time"];
      const names = Array.isArray(t["fields"])
        ? t["fields"].map((f) => (isObj(f) ? f["name"] : undefined))
        : [];
      if (
        !isObj(time) ||
        !(
          time["type"] === "timeless" ||
          (time["type"] === "event" && names.includes(time["field"]))
        )
      )
        out.push(`${tt}.time: { type: timeless }, or { type: event, field: <one of its fields> }`);
      if (!Array.isArray(t["rows"]) || !t["rows"].every(isObj))
        out.push(`${tt}.rows: a list of rows`);
    });
  });
  return out;
}

/** The fixture's provider, started; its address and key, the requests it got, how to stop it. */
export interface RunningProvider {
  readonly url: string;
  readonly key: string;
  readonly got: { method: string; path: string; body: unknown }[];
  close(): Promise<void>;
}

/** A moment as a number, its zone's name in brackets left off. */
const instant = (s: string) => Date.parse(s.replace(/\[[^\]]*\]$/, ""));

export async function startLinkedProvider(
  fixture: LinkedFixture,
  key: string,
): Promise<RunningProvider> {
  const got: RunningProvider["got"] = [];
  const served = fixture.channels.filter((c) => c.connected).flatMap((c) => c.tables);
  const byTarget = new Map(served.map((t) => [t.target, t]));
  const resolution = (t: LinkedTable) => ({
    fields: t.fields,
    time: t.time,
    structure_version: t.structure_version,
    ...(t.default_window_hours !== undefined
      ? { default_window_hours: t.default_window_hours }
      : {}),
  });
  /** A table's rows in a business time range (`from` included, `to` not); all of a timeless one. */
  const inRange = (t: LinkedTable, range: { from?: string; to?: string }) =>
    t.time.type === "timeless"
      ? t.rows
      : t.rows.filter((r) => {
          const v = r[(t.time as { field: string }).field];
          if (typeof v !== "string") return false;
          const at = instant(v);
          return (
            (range.from === undefined || at >= instant(range.from)) &&
            (range.to === undefined || at < instant(range.to))
          );
        });

  function handle(method: string, path: string, body: Obj): Obj | undefined {
    switch (`${method} ${path}`) {
      case "GET capabilities":
        return {
          interface_versions: [1],
          calls: ["resolve", "read", "catalog", "channels", "channel_tables"],
        };
      case "POST resolve": {
        const t = byTarget.get(String(body["target"]));
        return t === undefined
          ? { outcome: "not_found" }
          : { outcome: "resolved", resolution: resolution(t) };
      }
      case "POST read": {
        const t = byTarget.get(String(body["target"]));
        if (t === undefined) return { outcome: "target_not_found" };
        if (body["structure_version"] !== t.structure_version)
          return { outcome: "structure_unavailable", current_version: t.structure_version };
        const range = (isObj(body["range"]) ? body["range"] : {}) as { from?: string; to?: string };
        const limits = (isObj(body["limits"]) ? body["limits"] : {}) as {
          rows?: number;
          bytes?: number;
        };
        const fields = new Set(Array.isArray(body["fields"]) ? (body["fields"] as string[]) : []);
        const all = inRange(t, range).map((r) =>
          Object.fromEntries(Object.entries(r).filter(([k]) => fields.has(k))),
        );
        let rows = all.slice(0, limits.rows ?? all.length);
        let truncated: "rows" | "bytes" | undefined = rows.length < all.length ? "rows" : undefined;
        while (rows.length > 0 && JSON.stringify(rows).length > (limits.bytes ?? Infinity)) {
          rows = rows.slice(0, -1);
          truncated = "bytes";
        }
        return { outcome: "rows", rows, ...(truncated !== undefined ? { truncated } : {}) };
      }
      case "POST catalog": {
        const targets = Array.isArray(body["targets"]) ? (body["targets"] as Obj[]) : [];
        return {
          outcome: "catalog",
          entries: targets.map((x) => {
            const t = byTarget.get(String(x["target"]));
            if (t === undefined) return { target: x["target"], unavailable: true };
            const times =
              t.time.type === "event"
                ? t.rows
                    .map((r) => r[(t.time as { field: string }).field])
                    .filter((v): v is string => typeof v === "string")
                    .sort((a, b) => instant(a) - instant(b))
                : [];
            return {
              target: t.target,
              rows: t.rows.length,
              ...(times.length > 0
                ? {
                    earliest: (times[0] as string).replace(/\[.*\]$/, ""),
                    latest: (times.at(-1) as string).replace(/\[.*\]$/, ""),
                  }
                : {}),
            };
          }),
        };
      }
      case "POST channels":
        return {
          outcome: "channels",
          channels: fixture.channels.map((c) => ({
            channel: c.channel,
            name: c.name,
            connected: c.connected,
            ...(c.last_sync !== undefined ? { last_sync: c.last_sync } : {}),
            ...(c.connect_at !== undefined ? { connect_at: c.connect_at } : {}),
            tables: c.tables.map((t) => t.table),
          })),
        };
      case "POST channel_tables": {
        const c = fixture.channels.find((x) => x.channel === body["channel"]);
        if (c === undefined) return { outcome: "not_found" };
        return {
          outcome: "tables",
          tables: c.tables.map((t) => ({ table: t.table, target: t.target, ...resolution(t) })),
        };
      }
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
      if (req.headers.authorization !== `Bearer ${key}`) return send(401);
      const out = handle(req.method ?? "", path, isObj(body) ? body : {});
      return out === undefined ? send(404) : send(200, out);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    key,
    got,
    close: async () => {
      server.closeAllConnections();
      await new Promise((ok) => server.close(ok));
    },
  };
}
