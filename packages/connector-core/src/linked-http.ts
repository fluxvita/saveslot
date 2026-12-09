// The provider interface of saveslot's specification (02-architecture), version 1, over HTTP: what
// saveslot calls to resolve a linked table's target, read its rows, fetch catalog facts, and list
// channels and their tables. A host mounts `handle` where saveslot reaches it, as it mounts the
// connectors' `handle`; the address it gives saveslot is the path before the call's name.
//
// Every call carries the key shared with saveslot (`Authorization: Bearer <key>`); without it, or
// with another, it is refused (401) before anything else. The tenant and the caller are saveslot's
// to say: they are taken as given, which the key is what makes safe. The tenant is the host's
// account.
//
// `GET capabilities` and `POST` of `resolve`, `read`, `catalog`, `channels` and `channel_tables`,
// each with a JSON body and a JSON answer of the interface's shapes. A call it does not know is
// 404; a request not of its call's shape is 400. The provider's text (a reason, a channel's name, a
// description) is at most 512 code points.

import { createHash, timingSafeEqual } from "node:crypto";
import {
  LINKED_CALLS,
  LINKED_INTERFACE_VERSIONS,
  type LinkedCaller,
  type LinkedField,
  type LinkedProvider,
  type LinkedTime,
  MAX_READ_ROWS,
} from "./linked.ts";
import { CoreError, isObject } from "./model.ts";

/** The longest text of the provider's, in code points, as the provider interface bounds it. */
export const LINKED_TEXT_MAX = 512;

type Json = Record<string, unknown>;

/** Answers saveslot's call `request` with `provider`, if it carries `key`. */
export async function handleLinked(
  provider: LinkedProvider,
  key: string | undefined,
  request: Request,
): Promise<Response> {
  if (!keyed(request, key))
    return error(401, "unauthenticated", "the service key is missing or not this provider's");
  const call = new URL(request.url).pathname.replace(/\/+$/, "").split("/").at(-1) ?? "";
  if (call === "capabilities") {
    if (request.method !== "GET") return error(405, "method_not_allowed", "capabilities is a GET");
    return Response.json({
      interface_versions: [...LINKED_INTERFACE_VERSIONS],
      calls: [...LINKED_CALLS],
    });
  }
  if (!(LINKED_CALLS as readonly string[]).includes(call)) {
    return error(404, "not_found", "this provider does not know that call");
  }
  if (request.method !== "POST") return error(405, "method_not_allowed", `${call} is a POST`);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error(400, "invalid_argument", "the body is not JSON", { param: "" });
  }
  try {
    if (!isObject(body)) throw bad("", "an object");
    switch (call) {
      case "resolve":
        return Response.json(await resolve(provider, body));
      case "read":
        return Response.json(await read(provider, body));
      case "catalog":
        return Response.json(await catalog(provider, body));
      case "channels":
        return Response.json(await channels(provider, body));
      default:
        return Response.json(await channelTables(provider, body));
    }
  } catch (err) {
    // saveslot reads a status as the interface gives it: 401 and 403 are the key refused, 404 and
    // 501 a call not known, 429 and 5xx not reached, anything else an answer not of its shape. A
    // request not of its shape is 400; an error of another status from below is the provider's own
    // failure, 500, never to be read as one of those.
    if (err instanceof CoreError && err.status === 400) return err.toResponse();
    return error(500, "internal", "the provider failed");
  }
}

// ── Calls ────────────────────────────────────────────────────────────────────────────────────────

async function resolve(provider: LinkedProvider, body: Json): Promise<Json> {
  only(body, ["tenant", "target", "caller", "slot"]);
  // The slot the table is being added to: the hold after a removal is judged for it.
  const slot = body["slot"] === undefined ? undefined : text(body, "slot");
  const r = await provider.resolve({
    account: tenant(body),
    target: text(body, "target"),
    submitter: caller(body),
    ...(slot === undefined ? {} : { slot }),
  });
  if (r.ok) {
    return {
      outcome: "resolved",
      resolution: resolution(
        r.table.fields,
        r.table.time,
        r.table.structureVersion,
        r.table.defaultWindowHours,
      ),
    };
  }
  return r.code === "link_target_not_found"
    ? { outcome: "not_found" }
    : { outcome: "refused", reason: clip(r.reason) };
}

async function read(provider: LinkedProvider, body: Json): Promise<Json> {
  only(body, ["tenant", "target", "structure_version", "caller", "range", "fields", "limits"]);
  const range = body["range"];
  if (range !== undefined) {
    if (!isObject(range)) throw bad("range", "{ from?, to? }");
    only(range, ["from", "to"], "range/");
  }
  const fields = body["fields"];
  if (
    !Array.isArray(fields) ||
    fields.length === 0 ||
    !fields.every((f) => typeof f === "string" && f !== "")
  ) {
    throw bad("fields", "a list of field names");
  }
  const limits = body["limits"];
  if (!isObject(limits)) throw bad("limits", "{ rows, bytes }");
  only(limits, ["rows", "bytes"], "limits/");
  const rows = limits["rows"];
  const bytes = limits["bytes"];
  if (!Number.isInteger(rows) || (rows as number) < 1)
    throw bad("limits/rows", "a whole number, 1 or more");
  if (!Number.isInteger(bytes) || (bytes as number) < 1)
    throw bad("limits/bytes", "a whole number, 1 or more");
  const r = await provider.read({
    account: tenant(body),
    target: text(body, "target"),
    structureVersion: text(body, "structure_version"),
    caller: caller(body),
    ...(isObject(range) ? { time: { ...moment(range, "from"), ...moment(range, "to") } } : {}),
    fields: fields as string[],
    // More than this build reads at once is more than saveslot takes: it is told by the bytes.
    limit: Math.min(rows as number, MAX_READ_ROWS),
    maxBytes: bytes as number,
  });
  if (r.ok) {
    const filtered = r.withheld.map((w) => ({
      ...(w.from === null ? {} : { from: w.from }),
      ...(w.to === null ? {} : { to: w.to }),
      ...(w.fields === null ? {} : { fields: [...w.fields] }),
      reason: clip(w.reason),
    }));
    return {
      outcome: "rows",
      rows: r.rows,
      // Cut by the rows or the bytes asked for: saveslot does not take a cut answer as whole.
      ...(r.limitedBy === null ? {} : { truncated: r.limitedBy }),
      ...(filtered.length > 0 ? { filtered } : {}),
    };
  }
  if (r.code === "structure_changed")
    return { outcome: "structure_unavailable", current_version: r.current };
  // Refused only at resolve: a target that no longer resolves is gone, as far as a read goes.
  return { outcome: "target_not_found" };
}

async function catalog(provider: LinkedProvider, body: Json): Promise<Json> {
  only(body, ["tenant", "caller", "targets"]);
  const who = caller(body);
  const targets = body["targets"];
  if (!Array.isArray(targets) || targets.length === 0)
    throw bad("targets", "a list of { target, structure_version }");
  const names = targets.map((t, i) => {
    if (!isObject(t)) throw bad(`targets/${i}`, "{ target, structure_version }");
    only(t, ["target", "structure_version"], `targets/${i}/`);
    text(t, "structure_version", `targets/${i}/`);
    return text(t, "target", `targets/${i}/`);
  });
  const entries = await provider.catalog(tenant(body), names, who);
  return {
    outcome: "catalog",
    entries: entries.map((e) =>
      e.ok
        ? {
            target: e.target,
            rows: e.rows,
            ...(e.earliest === null ? {} : { earliest: e.earliest }),
            ...(e.latest === null ? {} : { latest: e.latest }),
          }
        : { target: e.target, unavailable: true },
    ),
  };
}

async function channels(provider: LinkedProvider, body: Json): Promise<Json> {
  only(body, ["tenant", "caller"]);
  const who = caller(body);
  // saveslot refuses a connection limited to some slots before it asks: there is nothing for one.
  if (!sees(who)) return { outcome: "channels", channels: [] };
  const v = await provider.channels(tenant(body), who);
  const sources = new Set(v.connected.map((c) => c.source));
  return {
    outcome: "channels",
    channels: [
      ...v.connected.map((c) => ({
        channel: c.sourceAccount,
        name: clip(c.source),
        connected: true,
        ...(c.lastSyncAt === null ? {} : { last_sync: c.lastSyncAt }),
        // Connected once, and none of its connections is now: it reports nothing until reconnected.
        failing: c.error !== null,
        tables: c.tables,
      })),
      // The host's list, as it is, but for a source the account has already connected.
      ...v.connectable
        .filter((c) => !sources.has(c.name))
        .map((c) => ({
          channel: c.name,
          name: clip(c.name),
          connected: false,
          connect_at: c.connect,
          tables: [...c.tables],
        })),
    ],
  };
}

async function channelTables(provider: LinkedProvider, body: Json): Promise<Json> {
  only(body, ["tenant", "channel", "caller"]);
  const who = caller(body);
  const channel = text(body, "channel");
  if (!sees(who)) return { outcome: "not_found" };
  try {
    const v = await provider.tables(tenant(body), channel, who);
    return {
      outcome: "tables",
      tables: v.tables.flatMap((t) =>
        t.linkable
          ? [
              {
                table: t.table,
                target: t.target,
                ...resolution(t.fields, t.time, t.structureVersion, t.defaultWindowHours),
              },
            ]
          : [],
      ),
    };
  } catch (err) {
    if (err instanceof CoreError && err.status === 404) return { outcome: "not_found" };
    throw err;
  }
}

// ── Shapes ───────────────────────────────────────────────────────────────────────────────────────

function resolution(
  fields: readonly LinkedField[],
  time: LinkedTime,
  version: string,
  windowHours: number | null,
): Json {
  return {
    fields: fields.map((f) => ({ ...f, description: clip(f.description) })),
    time,
    structure_version: version,
    ...(windowHours === null ? {} : { default_window_hours: windowHours }),
  };
}

function caller(body: Json): LinkedCaller {
  const c = body["caller"];
  if (
    !isObject(c) ||
    typeof c["principal"] !== "string" ||
    c["principal"] === "" ||
    (c["kind"] !== "user" && c["kind"] !== "connection") ||
    typeof c["all_slots"] !== "boolean"
  ) {
    throw bad("caller", '{ principal, kind: "user" | "connection", all_slots }');
  }
  only(c, ["principal", "kind", "all_slots"], "caller/");
  // Which slots a limited connection has is not said; that it is limited is all the provider needs.
  return { principal: c["principal"], kind: c["kind"], slots: c["all_slots"] ? "all" : [] };
}

/** Whether the caller sees channels: a user's session, or a connection that sees every slot. */
function sees(c: LinkedCaller): boolean {
  return c.kind === "user" || c.slots === "all" || c.slots === undefined;
}

function tenant(body: Json): string {
  return text(body, "tenant");
}

function text(body: Json, name: string, at = ""): string {
  const v = body[name];
  if (typeof v !== "string" || v === "") throw bad(`${at}${name}`, "text");
  return v;
}

/** An end of a range: an RFC 3339 moment with its offset. */
function moment(range: Json, name: "from" | "to"): Record<string, string> {
  const v = range[name];
  if (v === undefined) return {};
  if (typeof v !== "string") throw bad(`range/${name}`, "an RFC 3339 moment");
  return { [name]: v };
}

function only(body: Json, keys: readonly string[], at = ""): void {
  for (const k of Object.keys(body))
    if (!keys.includes(k)) throw bad(`${at}${k}`, "nothing: not a member of this call");
}

function bad(param: string, expected: string): CoreError {
  return new CoreError(400, "invalid_argument", `expected ${expected} at ${param || "the body"}`, {
    reason: "malformed",
    param,
  });
}

function error(status: number, code: string, message: string, extra: Json = {}): Response {
  return new CoreError(status, code, message, extra).toResponse();
}

/** Text of the provider's at most 512 code points. */
export function clip(s: string): string {
  const points = [...s];
  return points.length <= LINKED_TEXT_MAX ? s : points.slice(0, LINKED_TEXT_MAX).join("");
}

/** Whether the request carries the key: compared as digests, in constant time. */
function keyed(request: Request, key: string | undefined): boolean {
  if (key === undefined || key === "") return false;
  const header = request.headers.get("authorization") ?? "";
  const m = /^Bearer (.+)$/i.exec(header);
  if (!m?.[1]) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(m[1]), digest(key));
}
