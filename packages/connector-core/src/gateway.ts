// The part a connector calls: the four operations of the service the connector SDKs use
// (`GET /v1/slots/{slot}`, `GET /v1/slots/{slot}/tables`, `POST /v1/drafts`, `POST /v1/writes`),
// with the same shapes, so a connector reaches connector-core by its base URL and credential
// alone. What it declares and writes is kept here, per account, and not written to the service:
// a slot it declares is the layout of its records, and its writes are what the source has.
//
// Writes are by source key only: every table must declare one, since a record is kept as the
// mirror of the source's record with that key. `update` by key keeps the record as sent (fields
// not sent keep their value); `revoke` by key marks the source's record deleted and drops its data.
//
// A write is checked the way the service checks it (values against their declared types, required
// fields), so a record the service would refuse is refused here, when the connector reports it,
// rather than later, when a subscription syncs it.
//
// A layout once made grows only: a draft on it (`base_version` its version) may add tables and
// optional fields, as the service takes them by default (`add_table`, `add_optional_field`), and
// nothing else. Each such draft moves the layout's version on by one; records kept before read a new
// field as absent, and subscriptions do not change.

import { eventTime, isTimeZone, toTimestamp } from "./event-time.ts";
import {
  type Context,
  CoreError,
  canonical,
  type FieldDocument,
  isObject,
  LANGUAGE_TAG,
  layoutDigest,
  MAX_LABEL,
  recordKey,
  storable,
  type TableDocument,
} from "./model.ts";
import { digest, newId } from "./seal.ts";
import { checkValue, type ValidationDetail } from "./values.ts";

/** Ops in one write. */
const MAX_OPS = 500;
/** A write's receipt is kept this long for its idempotency key. */
const IDEMPOTENCY_MS = 24 * 3600_000;

interface Connection {
  id: string;
  sourceAccountId: string;
}

/** A source account's records changed: called after the change is committed. */
export type OnChanged = (sourceAccountId: string) => void;

export async function handleGateway(
  ctx: Context,
  request: Request,
  onChanged: OnChanged,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const route = matchRoute(request.method, url.pathname);
    if (!route) throw new CoreError(404, "not_found", "no such operation", { reason: "route" });
    const connection = await authenticate(ctx, request);
    switch (route.op) {
      case "slot":
        return Response.json(await readSlot(ctx, connection, route.slot));
      case "tables":
        return Response.json(
          await readTables(ctx, connection, route.slot, url.searchParams.get("tables")),
        );
      case "schema":
        return Response.json(await readSchema(ctx, connection, route.slot));
      case "draft":
        return Response.json(await draft(ctx, connection, await body(request)));
      case "write": {
        const result = await write(
          ctx,
          connection,
          request.headers.get("idempotency-key"),
          await body(request),
        );
        if (result.changed) onChanged(connection.sourceAccountId);
        return Response.json(result.receipt);
      }
    }
  } catch (err) {
    if (err instanceof CoreError) return err.toResponse();
    throw err;
  }
}

type Route = { op: "slot" | "tables" | "schema"; slot: string } | { op: "draft" | "write" };

/** The operation a path names; it ends with the service's path, after whatever prefix the host mounts it at. */
function matchRoute(method: string, path: string): Route | undefined {
  let m = /\/v1\/slots\/([^/]+)$/.exec(path);
  if (m && method === "GET") return { op: "slot", slot: slotName(m[1] as string) };
  m = /\/v1\/slots\/([^/]+)\/tables$/.exec(path);
  if (m && method === "GET") return { op: "tables", slot: slotName(m[1] as string) };
  m = /\/v1\/slots\/([^/]+)\/schema$/.exec(path);
  if (m && method === "GET") return { op: "schema", slot: slotName(m[1] as string) };
  if (/\/v1\/drafts$/.test(path) && method === "POST") return { op: "draft" };
  if (/\/v1\/writes$/.test(path) && method === "POST") return { op: "write" };
  return undefined;
}

/** A slot name from the path; one that is not valid percent-encoding is refused, not thrown. */
function slotName(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new CoreError(400, "invalid_argument", "the slot name is not valid percent-encoding", {
      reason: "malformed",
      param: "slot",
    });
  }
}

async function body(request: Request): Promise<Record<string, unknown>> {
  const parsed: unknown = await request.json().catch(() => undefined);
  if (!isObject(parsed))
    throw new CoreError(400, "invalid_argument", "expected a JSON object", { reason: "malformed" });
  return parsed;
}

/** The connection a bearer token names; a missing, unknown or disconnected one is 401, whatever the reason. */
async function authenticate(ctx: Context, request: Request): Promise<Connection> {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  if (token !== undefined) {
    const { rows } = await ctx.db.query<{ id: string; source_account_id: string }>(
      `select id, source_account_id from ${ctx.s}.connections where token_digest = $1 and status = 'connected'`,
      [digest(token)],
    );
    const row = rows[0];
    if (row) return { id: row.id, sourceAccountId: row.source_account_id };
  }
  throw new CoreError(401, "unauthenticated", "the credential is missing, expired or revoked");
}

async function layout(ctx: Context, c: Connection, slot: string) {
  const { rows } = await ctx.db.query<{ slot: string; timezone: string; sv: number }>(
    `select slot, timezone, sv from ${ctx.s}.layouts where source_account_id = $1 and lower(slot) = lower($2)`,
    [c.sourceAccountId, slot],
  );
  return rows[0];
}

async function tablesOf(ctx: Context, c: Connection, slot: string): Promise<TableDocument[]> {
  const { rows } = await ctx.db.query<{ definition: TableDocument }>(
    `select definition from ${ctx.s}.layout_tables where source_account_id = $1 and slot = $2 order by name`,
    [c.sourceAccountId, slot],
  );
  return rows.map((r) => r.definition);
}

async function readSlot(ctx: Context, c: Connection, slot: string) {
  const found = await layout(ctx, c, slot);
  if (!found) throw new CoreError(404, "not_found", `no slot ${slot}`, { reason: "slot" });
  const tables = await tablesOf(ctx, c, found.slot);
  return {
    slots: [
      {
        slot: found.slot,
        slot_id: `${c.sourceAccountId}:${found.slot}`,
        sv: found.sv,
        timezone: found.timezone,
        tables: tables.map((t) => ({ table: t.name, kind: "base" })),
      },
    ],
  };
}

async function readTables(ctx: Context, c: Connection, slot: string, names: string | null) {
  const found = await layout(ctx, c, slot);
  if (!found) throw new CoreError(404, "not_found", `no slot ${slot}`, { reason: "slot" });
  const wanted = new Set(
    (names ?? "")
      .split(",")
      .filter(Boolean)
      .map((n) => n.toLowerCase()),
  );
  const tables = (await tablesOf(ctx, c, found.slot)).filter(
    (t) => wanted.size === 0 || wanted.has(t.name.toLowerCase()),
  );
  return {
    tables: tables.map((t) => ({
      slot: found.slot,
      table: t.name,
      sv: found.sv,
      kind: "base",
      fields: t.fields,
      external_key: t.external_key,
    })),
  };
}

/**
 * The layout as a schema document, as the service gives a slot's (`GET /v1/slots/{slot}/schema`):
 * `base_version` filled in, so a connector can add to it and hand it back as a draft.
 */
async function readSchema(ctx: Context, c: Connection, slot: string) {
  const found = await layout(ctx, c, slot);
  if (!found) throw new CoreError(404, "not_found", `no slot ${slot}`, { reason: "slot" });
  const tables = await tablesOf(ctx, c, found.slot);
  return {
    level: "schema",
    slot: found.slot,
    sv: found.sv,
    document: { slot: found.slot, base_version: found.sv, timezone: found.timezone, tables },
  };
}

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;

/** Keys of a draft's document this version takes. `drop_*` only empty: nothing is dropped. */
const DOCUMENT_KEYS = new Set(["slot", "base_version", "timezone", "tables"]);
const EMPTY_ONLY = new Set(["drop_tables", "drop_fields"]);

/** One change a draft on a layout made makes. */
interface LayoutChange {
  readonly target: { readonly table: string; readonly field?: string };
  readonly change: "add_table" | "add_optional_field";
}

/**
 * A schema draft: one that creates a connector's layout (`base_version: null`), or one that adds
 * tables and optional fields to a layout made (`base_version` its version). Any other change of a
 * layout made is `not_in_this_version`.
 */
async function draft(ctx: Context, c: Connection, request: Record<string, unknown>) {
  const doc = request["document"];
  if (!isObject(doc))
    throw new CoreError(400, "invalid_argument", "a draft needs a document", { param: "document" });
  const slot = doc["slot"];
  const timezone = doc["timezone"];
  if (typeof slot !== "string" || !NAME.test(slot)) throw invalid("document/slot", "a slot name");
  if (typeof timezone !== "string" || timezone === "")
    throw invalid("document/timezone", "a time zone");
  const base = doc["base_version"];
  if (base !== null) {
    if (typeof base !== "number" || !Number.isSafeInteger(base) || base < 1)
      throw invalid("document/base_version", "null, or the version of the layout read");
    return change(ctx, c, doc, slot, timezone, base);
  }
  // As the service refuses it: a zone the runtime does not know would leave every local time and
  // date of its tables without an event time.
  if (!isTimeZone(timezone)) {
    throw new CoreError(
      422,
      "validation_failed",
      `${timezone} is not a time zone name: UTC, or an Area/Location name such as Asia/Shanghai`,
      { details: [{ path: "timezone", code: "timezone_unknown" }] },
    );
  }
  const checked = checkTables(doc["tables"]);
  const now = ctx.now();
  await ctx.db.transaction(async (tx) => {
    const { rows } = await tx.query(
      `insert into ${ctx.s}.layouts (source_account_id, slot, timezone, created_at, sv) values ($1, $2, $3, $4, 1)
       on conflict do nothing returning slot`,
      [c.sourceAccountId, slot, timezone, now],
    );
    if (rows.length === 0) {
      throw notInThisVersion(
        "document/base_version",
        "the layout is made: add tables or optional fields to it with a draft on its version (base_version)",
      );
    }
    for (const t of checked) {
      await tx.query(
        `insert into ${ctx.s}.layout_tables (source_account_id, slot, name, definition) values ($1, $2, $3, $4)`,
        [c.sourceAccountId, slot, t.name, JSON.stringify(t)],
      );
    }
    await tx.query(
      `insert into ${ctx.s}.layout_changes (source_account_id, slot, sv, changes, digest, created_at)
       values ($1, $2, 1, $3, $4, $5)`,
      [
        c.sourceAccountId,
        slot,
        JSON.stringify(checked.map((t) => ({ target: { table: t.name }, change: "add_table" }))),
        layoutDigest(checked),
        now,
      ],
    );
  });
  return {
    draft: newId("dr"),
    slot,
    slot_id: `${c.sourceAccountId}:${slot}`,
    target_sv: 1,
    outcome: "applied",
    sv: 1,
  };
}

/** A draft's tables, each checked, names used once; at least one. */
function checkTables(tables: unknown): TableDocument[] {
  if (!Array.isArray(tables) || tables.length === 0)
    throw invalid("document/tables", "at least one table");
  const seen = new Set<string>();
  return tables.map((t, i) => {
    const table = checkTable(t, `document/tables/${i}`);
    if (seen.has(table.name.toLowerCase()))
      throw invalid(`document/tables/${i}/name`, "a table name used once");
    seen.add(table.name.toLowerCase());
    return table;
  });
}

/**
 * A draft on a layout made. It lists the tables it adds or changes, each whole; a table it does not
 * list stays as it is (07-schema-evolution «schema 文档格式»). A table listed that the layout has
 * must be as the layout has it, with optional fields added; a table it does not have is added.
 * Nothing else is taken: a field or table dropped or renamed, a type, unit, key or time changed, a
 * required field added, all `not_in_this_version`, and the layout stays as it was.
 *
 * Under the source account's lock, the one writes take: a write sees the layout before the draft or
 * after it, never half of it; and two drafts on the same version take their turn, the second
 * answered `draft_outdated` as the service answers it.
 */
async function change(
  ctx: Context,
  c: Connection,
  doc: Record<string, unknown>,
  slot: string,
  timezone: string,
  base: number,
) {
  for (const key of Object.keys(doc)) {
    if (DOCUMENT_KEYS.has(key)) continue;
    const value = doc[key];
    if (EMPTY_ONLY.has(key) && Array.isArray(value) && value.length === 0) continue;
    throw notInThisVersion(
      `document/${key}`,
      `a connector's layout takes only new tables and new optional fields, not ${key}`,
    );
  }
  const tables = doc["tables"];
  if (!Array.isArray(tables) || tables.length === 0)
    throw invalid("document/tables", "at least one table");
  const now = ctx.now();
  return ctx.db.transaction(async (tx) => {
    await tx.query(`select 1 from ${ctx.s}.source_accounts where id = $1 for no key update`, [
      c.sourceAccountId,
    ]);
    const { rows: found } = await tx.query<{ slot: string; timezone: string; sv: number }>(
      `select slot, timezone, sv from ${ctx.s}.layouts
       where source_account_id = $1 and lower(slot) = lower($2) for update`,
      [c.sourceAccountId, slot],
    );
    const current = found[0];
    if (!current) throw new CoreError(404, "not_found", `no slot ${slot}`, { reason: "slot" });
    if (base !== current.sv) {
      throw new CoreError(
        409,
        "draft_outdated",
        `the layout ${current.slot} is at version ${current.sv}, not ${base}: read it again and draft on it`,
        { reason: "base_version", current_sv: current.sv },
      );
    }
    if (slot !== current.slot) {
      throw notInThisVersion("document/slot", "a connector's layout cannot be renamed");
    }
    if (timezone !== current.timezone) {
      throw notInThisVersion("document/timezone", "a connector's layout keeps its time zone");
    }
    const { rows: had } = await tx.query<{ definition: TableDocument }>(
      `select definition from ${ctx.s}.layout_tables where source_account_id = $1 and slot = $2 order by name`,
      [c.sourceAccountId, current.slot],
    );
    const existing = new Map(had.map((r) => [r.definition.name.toLowerCase(), r.definition]));
    const changes: LayoutChange[] = [];
    const added: TableDocument[] = [];
    const grown: TableDocument[] = [];
    const seen = new Set<string>();
    for (const [i, t] of tables.entries()) {
      const path = `document/tables/${i}`;
      if (!isObject(t) || typeof t["name"] !== "string") throw invalid(path, "a table");
      const lower = t["name"].toLowerCase();
      if (seen.has(lower)) throw invalid(`${path}/name`, "a table name used once");
      seen.add(lower);
      const before = existing.get(lower);
      if (before === undefined) {
        const table = checkTable(t, path);
        added.push(table);
        changes.push({ target: { table: table.name }, change: "add_table" });
        continue;
      }
      const fields = grow(before, t, path);
      if (fields.length === 0) continue;
      grown.push({ ...before, fields: [...before.fields, ...fields] });
      for (const f of fields) {
        changes.push({
          target: { table: before.name, field: f.name },
          change: "add_optional_field",
        });
      }
    }
    if (changes.length === 0) {
      throw new CoreError(400, "invalid_argument", "the draft changes nothing", {
        reason: "no_change",
        param: "document",
      });
    }
    for (const t of added) {
      await tx.query(
        `insert into ${ctx.s}.layout_tables (source_account_id, slot, name, definition) values ($1, $2, $3, $4)`,
        [c.sourceAccountId, current.slot, t.name, JSON.stringify(t)],
      );
    }
    for (const t of grown) {
      await tx.query(
        `update ${ctx.s}.layout_tables set definition = $4 where source_account_id = $1 and slot = $2 and name = $3`,
        [c.sourceAccountId, current.slot, t.name, JSON.stringify(t)],
      );
    }
    const sv = current.sv + 1;
    const after = new Map(existing);
    for (const t of [...added, ...grown]) after.set(t.name.toLowerCase(), t);
    await tx.query(
      `update ${ctx.s}.layouts set sv = $3 where source_account_id = $1 and slot = $2`,
      [c.sourceAccountId, current.slot, sv],
    );
    await tx.query(
      `insert into ${ctx.s}.layout_changes (source_account_id, slot, sv, changes, digest, created_at)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        c.sourceAccountId,
        current.slot,
        sv,
        JSON.stringify(changes),
        layoutDigest([...after.values()]),
        now,
      ],
    );
    return {
      draft: newId("dr"),
      slot: current.slot,
      slot_id: `${c.sourceAccountId}:${current.slot}`,
      target_sv: sv,
      outcome: "applied",
      sv,
      changes: changes.map((x) => ({
        ...x,
        class: x.change === "add_table" ? "create" : "metadata",
        auto: true,
      })),
    };
  });
}

/**
 * The fields a draft adds to a table the layout has: the table as listed must be the table as the
 * layout has it (`before`), every field of it included and unchanged, besides the fields it adds,
 * each optional. Anything else is `not_in_this_version`.
 */
function grow(before: TableDocument, t: Record<string, unknown>, path: string): FieldDocument[] {
  const { fields: listed, ...rest } = t;
  const { fields: had, ...was } = before;
  if (canonical(rest) !== canonical(was)) {
    throw notInThisVersion(
      path,
      `the table ${before.name} is changed: only optional fields can be added to it`,
    );
  }
  if (!Array.isArray(listed)) throw invalid(`${path}/fields`, "the table's fields");
  const byName = new Map(had.map((f) => [f.name.toLowerCase(), f]));
  const kept = new Set<string>();
  const added: FieldDocument[] = [];
  for (const [i, f] of listed.entries()) {
    const at = `${path}/fields/${i}`;
    const field = checkField(f, at);
    const lower = field.name.toLowerCase();
    if (kept.has(lower)) throw invalid(`${at}/name`, "a field name used once in its table");
    kept.add(lower);
    const old = byName.get(lower);
    if (old !== undefined) {
      if (canonical(old) !== canonical(field)) {
        throw notInThisVersion(
          at,
          `the field ${before.name}.${old.name} is changed: a field once declared stays as it is`,
        );
      }
      continue;
    }
    if (field.required === true) {
      throw notInThisVersion(
        `${at}/required`,
        `the new field ${before.name}.${field.name} is required: only optional fields can be added to a table the layout has`,
      );
    }
    added.push(field);
  }
  for (const f of had) {
    if (!kept.has(f.name.toLowerCase())) {
      throw notInThisVersion(
        `${path}/fields`,
        `the field ${before.name}.${f.name} is left out: a field once declared is not dropped`,
      );
    }
  }
  return added;
}

function notInThisVersion(param: string, message: string): CoreError {
  return new CoreError(501, "not_in_this_version", message, { reason: "layout_change", param });
}

function checkField(f: unknown, path: string): FieldDocument {
  if (
    !isObject(f) ||
    typeof f["name"] !== "string" ||
    !NAME.test(f["name"]) ||
    typeof f["type"] !== "string"
  ) {
    throw invalid(path, "a field with a name and a type");
  }
  checkLabels(f["labels"], `${path}/labels`);
  return f as unknown as FieldDocument;
}

function checkTable(t: unknown, path: string): TableDocument {
  if (!isObject(t)) throw invalid(path, "a table");
  const name = t["name"];
  if (typeof name !== "string" || !NAME.test(name)) throw invalid(`${path}/name`, "a table name");
  if (t["kind"] !== "base") throw invalid(`${path}/kind`, "a base table");
  if (!isObject(t["time"]) || typeof t["time"]["type"] !== "string")
    throw invalid(`${path}/time`, "a time type");
  const fields = t["fields"];
  if (!Array.isArray(fields) || fields.length === 0)
    throw invalid(`${path}/fields`, "at least one field");
  const names = new Set<string>();
  for (const [i, f] of fields.entries()) names.add(checkField(f, `${path}/fields/${i}`).name);
  // A field's aliases, which a linked table's field takes from it: checked here, when the table is
  // declared, so that one cannot break resolving the table later.
  const folded = new Set([...names].map(foldAscii));
  for (const [i, f] of fields.entries())
    checkAliases((f as Record<string, unknown>)["aliases"], folded, `${path}/fields/${i}/aliases`);
  checkLabels(t["labels"], `${path}/labels`);
  const key = t["external_key"];
  // Records are kept as a mirror of the source's: each needs the ID the source gives it.
  if (
    !Array.isArray(key) ||
    key.length === 0 ||
    !key.every((k) => typeof k === "string" && names.has(k))
  ) {
    throw new CoreError(
      422,
      "validation_failed",
      `the table ${name} needs a source key (external_key) of its own fields`,
      {
        reason: "external_key_required",
        param: `${path}/external_key`,
      },
    );
  }
  return t as unknown as TableDocument;
}

/** Without ASCII case, as names are compared. */
const foldAscii = (x: string): string => x.replace(/[A-Z]/g, (c) => c.toLowerCase());
/** The boundary markers of untrusted text, never in an alias. */
const MARKERS = ["<untrusted-data-", "</untrusted-data-"];

/**
 * A field's aliases, when given, under a schema field's rules (07-schema-evolution «Aliases»;
 * decision linked-field-aliases §3.1): at most 8; each well-formed NFC text, not empty, at most 64
 * code points, no control character or line or paragraph separator, no white space around it, no
 * boundary marker; none twice in the field nor any field's name, without ASCII case. `[]` is none.
 */
function checkAliases(aliases: unknown, names: ReadonlySet<string>, param: string): void {
  if (aliases === undefined) return;
  const seen = new Set<string>();
  const ok =
    Array.isArray(aliases) &&
    aliases.length <= 8 &&
    aliases.every((a) => {
      const good =
        typeof a === "string" &&
        a !== "" &&
        a.isWellFormed() &&
        a.normalize("NFC") === a &&
        [...a].length <= 64 &&
        !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(a) &&
        !/^\s|\s$/u.test(a) &&
        !MARKERS.some((m) => a.includes(m)) &&
        !seen.has(foldAscii(a)) &&
        !names.has(foldAscii(a));
      if (typeof a === "string") seen.add(foldAscii(a));
      return good;
    });
  if (!ok) throw invalid(param, "at most 8 aliases, each a name for people (07 «Aliases»)");
}

/** Labels, when given: names by language tag, each 1–MAX_LABEL characters. */
function checkLabels(labels: unknown, param: string): void {
  if (labels === undefined) return;
  if (
    !isObject(labels) ||
    !Object.entries(labels).every(
      ([tag, label]) =>
        LANGUAGE_TAG.test(tag) &&
        typeof label === "string" &&
        label.trim() !== "" &&
        label.length <= MAX_LABEL,
    )
  ) {
    throw invalid(param, `names by language tag, each 1–${MAX_LABEL} characters`);
  }
}

function invalid(param: string, expected: string): CoreError {
  return new CoreError(400, "invalid_argument", `expected ${expected} at ${param}`, {
    reason: "malformed",
    param,
  });
}

type Outcome = "created" | "updated" | "unchanged" | "revoked" | "absent";

/** Writes by source key into the connection's source account. */
async function write(
  ctx: Context,
  c: Connection,
  idempotencyKey: string | null,
  request: Record<string, unknown>,
): Promise<{ receipt: Record<string, unknown>; changed: boolean }> {
  const ops = request["ops"];
  if (!Array.isArray(ops) || ops.length === 0) throw invalid("ops", "at least one op");
  if (ops.length > MAX_OPS)
    throw new CoreError(413, "too_large", `at most ${MAX_OPS} ops in a write`, { reason: "ops" });
  const requestDigest = digest(canonical(request));
  const now = ctx.now();
  return ctx.db.transaction(async (tx) => {
    // One write at a time per source account, held until commit: `seq` comes from a sequence,
    // which is not transactional, so without it two writes could commit out of `seq` order and a
    // sync between the two commits would move a subscription past the later-committing one for
    // good. With it, within a source account (all a subscription reads) commit order is `seq`
    // order, and a sync never sees a `seq` before one it has not seen yet. `no key update` does
    // not hold back what only references the source account (a connection made meanwhile).
    await tx.query(`select 1 from ${ctx.s}.source_accounts where id = $1 for no key update`, [
      c.sourceAccountId,
    ]);
    if (idempotencyKey !== null) {
      const { rows } = await tx.query<{
        request_digest: string;
        response: Record<string, unknown>;
      }>(
        `select request_digest, response from ${ctx.s}.idempotency where connection_id = $1 and key = $2 and created_at > $3`,
        [c.id, idempotencyKey, new Date(now.getTime() - IDEMPOTENCY_MS)],
      );
      const earlier = rows[0];
      if (earlier) {
        if (earlier.request_digest !== requestDigest) {
          throw new CoreError(
            400,
            "invalid_argument",
            "this idempotency key was used with another request",
            {
              reason: "idempotency_key_reuse",
              param: "Idempotency-Key",
            },
          );
        }
        return { receipt: { ...earlier.response, replayed: true }, changed: false };
      }
    }
    const { rows: tableRows } = await tx.query<{
      slot: string;
      timezone: string;
      sv: number;
      definition: TableDocument;
    }>(
      `select t.slot, l.timezone, l.sv, t.definition
       from ${ctx.s}.layout_tables t join ${ctx.s}.layouts l using (source_account_id, slot)
       where t.source_account_id = $1`,
      [c.sourceAccountId],
    );
    const outcomes: Outcome[] = [];
    const details: ValidationDetail[] = [];
    /** What the write changes in each table's counts (`record_counts`), by slot and table. */
    const counted = new Map<
      string,
      { slot: string; table: string; live: number; deleted: number; timed: number }
    >();
    const recount = (slot: string, table: string, live: number, deleted: number, timed: number) => {
      const k = `${slot}\n${table}`;
      const c = counted.get(k) ?? { slot, table, live: 0, deleted: 0, timed: 0 };
      c.live += live;
      c.deleted += deleted;
      c.timed += timed;
      counted.set(k, c);
    };
    let seq: number | undefined;
    // The receipt's schema version: the latest of the layouts the write names.
    let sv = 1;
    for (const [i, op] of ops.entries()) {
      if (!isObject(op)) throw invalid(`ops/${i}`, "an op");
      const found = findTable(tableRows, op["table"]);
      if (!found) {
        throw new CoreError(404, "unknown_table", `no table ${String(op["table"])}`, {
          param: `ops/${i}/table`,
          op: i,
        });
      }
      const { slot, timezone, definition: table } = found;
      sv = Math.max(sv, found.sv);
      const keyValues = op["external_key"];
      if (!isObject(keyValues) || !sameKeys(Object.keys(keyValues), table.external_key)) {
        throw new CoreError(400, "invalid_argument", `ops/${i} must name the table's source key`, {
          reason: "external_key",
          param: `ops/${i}/external_key`,
          op: i,
        });
      }
      for (const f of table.external_key) {
        if (keyValues[f] === null || keyValues[f] === undefined)
          throw invalid(`ops/${i}/external_key/${f}`, "a value");
      }
      const qualified = `${slot}.${table.name}`;
      const byName = new Map(table.fields.map((f) => [f.name, f]));
      let keyValid = true;
      for (const f of table.external_key) {
        const field = byName.get(f);
        const code = field && checkValue(field, keyValues[f]);
        if (code) {
          details.push({ op: i, table: qualified, field: f, code });
          keyValid = false;
        }
      }
      if (!keyValid) {
        outcomes.push("unchanged");
        continue;
      }
      const key = recordKey(table.external_key, keyValues);
      // Kept as the key has them: text in NFC, so the same record in NFD is the same data.
      const keyData = Object.fromEntries(
        table.external_key.map((f) => {
          const v = keyValues[f];
          return [f, typeof v === "string" ? v.normalize("NFC") : v];
        }),
      );
      const { rows: existing } = await tx.query<{
        data: Record<string, unknown> | null;
        digest: string;
        deleted: boolean;
        timed: boolean;
      }>(
        `select data, digest, deleted, event_at is not null as timed from ${ctx.s}.records
         where source_account_id = $1 and slot = $2 and table_name = $3 and record_key = $4 for update`,
        [c.sourceAccountId, slot, table.name, key],
      );
      const before = existing[0];
      if (op["intent"] === "revoke") {
        if (!before || before.deleted) {
          outcomes.push("absent");
          continue;
        }
        seq = await nextSeq(tx, ctx.s);
        // What the source deleted is not kept: only the key stays, for the subscriptions to revoke
        // the row by. Nothing reads the data again; a record reported again is written from its
        // `set` alone.
        await tx.query(
          `update ${ctx.s}.records set deleted = true, data = null, event_at = null, digest = '', seq = $5, updated_at = $6
           where source_account_id = $1 and slot = $2 and table_name = $3 and record_key = $4`,
          [c.sourceAccountId, slot, table.name, key, seq, now],
        );
        recount(slot, table.name, -1, 1, before.timed ? -1 : 0);
        outcomes.push("revoked");
        continue;
      }
      if (op["intent"] !== "update") {
        throw new CoreError(
          400,
          "invalid_argument",
          "only update and revoke by source key are taken here",
          {
            reason: "intent",
            param: `ops/${i}/intent`,
            op: i,
          },
        );
      }
      const set = op["set"];
      if (!isObject(set)) throw invalid(`ops/${i}/set`, "the fields to write");
      const declared = new Set(table.fields.map((f) => f.name));
      for (const f of Object.keys(set)) {
        if (!declared.has(f)) {
          throw new CoreError(
            422,
            "validation_failed",
            `the table ${table.name} has no field ${f}`,
            {
              reason: "unknown_field",
              param: `ops/${i}/set/${f}`,
              op: i,
            },
          );
        }
      }
      let valid = true;
      for (const [f, v] of Object.entries(set)) {
        const field = byName.get(f);
        if (!field) continue;
        // `null` clears an optional field; a required one cannot be cleared.
        const code =
          v === null
            ? field.required === true
              ? "required_missing"
              : undefined
            : checkValue(field, v);
        if (code) {
          details.push({ op: i, table: qualified, field: f, code });
          valid = false;
        }
      }
      const exists = before !== undefined && !before.deleted;
      // A record made by this op (new, or made again after the source deleted it) is a row the
      // service adds: it needs every required field.
      if (!exists) {
        for (const f of table.fields) {
          if (f.required === true && (set[f.name] ?? keyData[f.name] ?? null) === null) {
            if (!(f.name in set))
              details.push({ op: i, table: qualified, field: f.name, code: "required_missing" });
            valid = false;
          }
        }
      }
      if (!valid) {
        outcomes.push("unchanged");
        continue;
      }
      const previous = exists ? (before.data ?? {}) : {};
      const data = { ...previous, ...set, ...keyData };
      // Text the checks above let through (a field of a type this build does not know) that the
      // database cannot keep as JSON.
      if (!storable(data)) {
        for (const [f, v] of Object.entries({ ...set, ...keyData })) {
          if (!storable(v)) details.push({ op: i, table: qualified, field: f, code: "malformed" });
        }
        outcomes.push("unchanged");
        continue;
      }
      const dataDigest = digest(canonical(data));
      if (before && !before.deleted && before.digest === dataDigest) {
        outcomes.push("unchanged");
        continue;
      }
      seq = await nextSeq(tx, ctx.s);
      const at = eventTime(table, timezone, data);
      await tx.query(
        // `made_seq` moves only when the record is made: new, or made again after a deletion.
        `insert into ${ctx.s}.records (source_account_id, slot, table_name, record_key, data, event_at, digest, deleted, seq, made_seq, updated_at)
         values ($1, $2, $3, $4, $5, ${toTimestamp("$6")}, $7, false, $8, $8, $9)
         on conflict (source_account_id, slot, table_name, record_key)
         do update set data = excluded.data, event_at = excluded.event_at, digest = excluded.digest,
           deleted = false, seq = excluded.seq, updated_at = excluded.updated_at,
           made_seq = case when records.deleted then excluded.made_seq else records.made_seq end`,
        [c.sourceAccountId, slot, table.name, key, JSON.stringify(data), at, dataDigest, seq, now],
      );
      recount(
        slot,
        table.name,
        exists ? 0 : 1,
        before?.deleted ? -1 : 0,
        (at === null ? 0 : 1) - (before !== undefined && !before.deleted && before.timed ? 1 : 0),
      );
      outcomes.push(before && !before.deleted ? "updated" : "created");
    }
    // Refused as a whole, as the service refuses a write: nothing of it is kept.
    if (details.length > 0) {
      throw new CoreError(422, "validation_failed", "values do not fit their fields", { details });
    }
    const changes = [...counted.values()].filter(
      (c) => c.live !== 0 || c.deleted !== 0 || c.timed !== 0,
    );
    if (changes.length > 0) {
      // A table's first records make its row; the deltas are then its counts.
      await tx.query(
        `insert into ${ctx.s}.record_counts as c (source_account_id, slot, table_name, live, deleted, timed)
         select $1, u.slot, u.table_name, u.live, u.deleted, u.timed
         from unnest($2::text[], $3::text[], $4::bigint[], $5::bigint[], $6::bigint[])
           as u(slot, table_name, live, deleted, timed)
         on conflict (source_account_id, slot, table_name) do update set
           live = c.live + excluded.live, deleted = c.deleted + excluded.deleted,
           timed = c.timed + excluded.timed`,
        [
          c.sourceAccountId,
          changes.map((x) => x.slot),
          changes.map((x) => x.table),
          changes.map((x) => x.live),
          changes.map((x) => x.deleted),
          changes.map((x) => x.timed),
        ],
      );
    }
    const count = (o: Outcome) => outcomes.filter((x) => x === o).length;
    const receipt: Record<string, unknown> = {
      status: "saved",
      sv,
      ...(seq === undefined ? {} : { seq }),
      ops: outcomes.map((outcome, op_index) => ({ op_index, outcome })),
      derived: [],
      derived_total: 0,
      pending: [],
      superseded: [],
      external_key_summary: {
        created: count("created"),
        updated: count("updated"),
        unchanged: count("unchanged") + count("absent"),
        pending: 0,
        skipped: 0,
        revoked: count("revoked"),
      },
    };
    await tx.query(`update ${ctx.s}.connections set last_report_at = $2 where id = $1`, [
      c.id,
      now,
    ]);
    if (idempotencyKey !== null) {
      await tx.query(
        `insert into ${ctx.s}.idempotency (connection_id, key, request_digest, response, created_at) values ($1, $2, $3, $4, $5)
         on conflict (connection_id, key) do update set request_digest = excluded.request_digest, response = excluded.response, created_at = excluded.created_at`,
        [c.id, idempotencyKey, requestDigest, JSON.stringify(receipt), now],
      );
    }
    return { receipt, changed: seq !== undefined };
  });
}

async function nextSeq(
  tx: { query<R>(sql: string, p?: readonly unknown[]): Promise<{ rows: R[] }> },
  s: string,
): Promise<number> {
  const { rows } = await tx.query<{ seq: string }>(
    `select nextval('${s}.record_seq')::text as seq`,
  );
  return Number(rows[0]?.seq);
}

/** `slot.table`, or the table alone when only one slot of the connector has it. */
function findTable<T extends { slot: string; definition: TableDocument }>(
  tables: readonly T[],
  name: unknown,
): T | undefined {
  if (typeof name !== "string") return undefined;
  const dot = name.indexOf(".");
  const [slot, table] = dot < 0 ? [undefined, name] : [name.slice(0, dot), name.slice(dot + 1)];
  const matches = tables.filter(
    (t) =>
      t.definition.name.toLowerCase() === table.toLowerCase() &&
      (slot === undefined || t.slot.toLowerCase() === slot.toLowerCase()),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  const x = [...a].sort();
  const y = [...b].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}
