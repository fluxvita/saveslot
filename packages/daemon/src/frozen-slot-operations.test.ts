// What every operation answers about a slot in the grace period of its deletion (03-deletion
// «Deleting a whole slot», "During the grace period"; 04-contract section 10 `activity`, section
// 17; 12-artifacts/04-lifecycle §2, §3): one table, an entry for each operation of the service, asked by
// a connection whose range is every slot, one whose range is that slot only, and the user session.
// Each probe has a control showing that it reaches the slot when it is not frozen: a read is made
// before the confirmation, and all of them again after the cancellation. Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  authenticate,
  ContractError,
  Credentials,
  CursorKeys,
  closeLocalTenant,
  initLocalHome,
  kernelCall,
  type LocalTenant,
  localServedTenant,
  type Operation,
  openLocalTenant,
  type Principal,
  runOperation,
  sessionFile,
} from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";

type Loose = ReturnType<typeof JSON.parse>;
type Who = "all" | "only" | "user";
const WHO: readonly Who[] = ["all", "only", "user"];

const T = 120_000;
const NOW = "2026-12-01T09:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-frozen-operations-"));
const home = join(root, "home");
let t: LocalTenant;
let credentials: Credentials;
let cursors: CursorKeys;
const callers = {} as Record<Who, Principal>;

/** What the tenant holds of the slot, by the names the probes use. */
const at = {} as Record<
  | "slot"
  | "row"
  | "source"
  | "item"
  | "draft"
  | "artifact"
  | "token"
  | "doomed"
  | "doomedToken"
  | "other"
  | "wide"
  | "handle"
  | "slotHandle"
  | "deletion"
  | "privacy",
  string
>;
/** An ID of each shape that nothing has. */
const NONE = {
  slot: `sl_${"9".repeat(16)}`,
  row: `r_${"9".repeat(16)}`,
  source: `s_${"9".repeat(16)}`,
  item: `pi_${"9".repeat(16)}`,
  artifact: `ar_${"9".repeat(16)}`,
};

/** An entity's ID, of none: the slot's table keeps no state. */
const ENTITY = `e_${"9".repeat(26)}`;

let tasks = 0;
async function call(
  who: Principal,
  operation: Operation,
  body: unknown,
  now = NOW,
): Promise<Loose> {
  try {
    const c = kernelCall({
      principal: who,
      tenant: t,
      operation,
      body,
      now,
      windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
      cursors,
    });
    return await runOperation({
      tenant: localServedTenant(t, credentials),
      cursors,
      operation,
      call: c,
      warn: () => {},
    });
  } catch (e) {
    if (e instanceof ContractError) return { refused: e.code, message: e.message, ...e.detail };
    throw e;
  }
}

/** What no answer may carry of the frozen slot: its ID, its names, its rows, values and sources. */
const traces = (): string[] => [
  at.slot,
  "Pantry",
  "jars",
  "saffron",
  at.row,
  at.source,
  at.item,
  at.artifact,
  at.draft,
  at.doomed,
  at.privacy,
  // Known from the confirmation on.
  ...(at.deletion !== undefined ? [at.deletion] : []),
];
const tracesIn = (answer: unknown): string[] => {
  const text = JSON.stringify(answer);
  return traces().filter((x) => text.includes(x));
};

type Expected =
  /** Refused exactly as the same call naming what no tenant has (`twin`). */
  | "gone"
  /** Answered, with nothing of the slot in it. */
  | "silent"
  /** A user session's operation: refused before anything is looked up. */
  | "scope"
  /** Something of its own, checked here. */
  | ((answer: Loose) => void);

interface Probe {
  readonly by: string;
  readonly params: () => Record<string, unknown>;
  /** The same call naming what does not exist: what "gone" is compared with. */
  readonly twin?: () => Record<string, unknown>;
  readonly frozen: Readonly<Record<Who, Expected>>;
  /** Changes the slot, or uses a handle up: its control is made after the cancellation only. */
  readonly changes?: true;
  /** The control, when it is not "answered, with something of the slot in it". */
  readonly control?: (answer: Loose, who: Who) => void;
}

const each = (e: Expected): Record<Who, Expected> => ({ all: e, only: e, user: e });
/** Connections refused for their kind, the user session answered `e`. */
const userOnly = (e: Expected): Record<Who, Expected> => ({ all: "scope", only: "scope", user: e });
/** Not refused: the control of a call whose answer names nothing of the slot. */
const answered = (a: Loose) => expect(a).not.toHaveProperty("refused");
/** Artifacts of a slot that went: the user keeps them, a connection does not have them. */
const kept = (e: Expected): Record<Who, Expected> => ({ all: "gone", only: "gone", user: e });
const sourceRemoved = (a: Loose) => {
  expect(JSON.stringify(a)).toContain("source_removed");
  expect(JSON.stringify(a)).not.toMatch(/Pantry|saffron/);
};
const entriesOf = (a: Loose) => a.entries.filter((e: Loose) => e.slot_id === at.slot);
/** `activity`: of the slot, the entry of the confirmation only, with neither its name nor tables. */
const confirmationOnly = (a: Loose) => {
  const own = entriesOf(a);
  expect(own.map((e: Loose) => e.kind)).toEqual(["deletion"]);
  expect(own[0]).toMatchObject({ tables: [] });
  expect(JSON.stringify(a)).not.toMatch(/Pantry|jars|saffron/);
};

const SPEC = {
  spec_version: 1,
  title: "Shelf",
  queries: { all: { sql: "SELECT what FROM jars" } },
  blocks: [
    { id: "list", type: "table", query: "all", columns: [{ column: "what", label: "What" }] },
  ],
};
const TABLE = {
  name: "jars",
  kind: "base",
  description: "one row per jar",
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it holds" }],
};
const draftOf = (slot: string) => ({
  document: { slot, base_version: 1, timezone: "UTC", tables: [TABLE, { ...TABLE, name: "tins" }] },
});
const writeTo = (table: string) => ({
  sv: 1,
  evidence: [{ kind: "user_message", text: `a jar more, ${++tasks}` }],
  ops: [{ intent: "insert", table, set: { what: "cloves" } }],
});

/** One entry for each operation: a new one does not compile until it has its own. */
const PROBES: Readonly<Record<Operation, readonly Probe[]>> = {
  catalog: [
    { by: "list", params: () => ({}), frozen: each("silent") },
    {
      by: "list with profiles",
      params: () => ({ include_profiles: true }),
      frozen: each("silent"),
    },
    { by: "list with counts", params: () => ({ counts: true }), frozen: each("silent") },
    {
      by: "list of the slot, by name",
      params: () => ({ slot: "Pantry" }),
      twin: () => ({ slot: "Pantrx" }),
      frozen: each("gone"),
    },
    {
      by: "schema, by ID",
      params: () => ({ level: "schema", slot: at.slot }),
      twin: () => ({ level: "schema", slot: NONE.slot }),
      frozen: each("gone"),
    },
    {
      by: "schema with its draft",
      params: () => ({ level: "schema", slot: at.slot, draft: at.draft }),
      twin: () => ({ level: "schema", slot: NONE.slot, draft: at.draft }),
      frozen: each("gone"),
    },
    {
      by: "table",
      params: () => ({ level: "table", tables: ["Pantry.jars"] }),
      twin: () => ({ level: "table", tables: ["Pantrx.jars"] }),
      frozen: each("gone"),
    },
  ],
  query: [
    {
      by: "table",
      params: () => ({ table: "Pantry.jars" }),
      twin: () => ({ table: "Pantrx.jars" }),
      frozen: each("gone"),
    },
    {
      by: "one row",
      params: () => ({ table: "Pantry.jars", row: at.row }),
      twin: () => ({ table: "Pantrx.jars", row: NONE.row }),
      frozen: each("gone"),
    },
    {
      by: "one entity",
      params: () => ({ table: "Pantry.jars", entity: ENTITY }),
      twin: () => ({ table: "Pantrx.jars", entity: ENTITY }),
      frozen: each("gone"),
      // The table keeps no state, which is told of it only while it is there.
      control: (a) => expect(a).toMatchObject({ refused: "invalid_argument" }),
    },
    {
      by: "table without its slot",
      params: () => ({ table: "jars" }),
      twin: () => ({ table: "jarz" }),
      frozen: each("gone"),
    },
  ],
  history: [
    {
      by: "timeline of a row",
      params: () => ({ table: "Pantry.jars", row: at.row }),
      twin: () => ({ table: "Pantrx.jars", row: NONE.row }),
      frozen: each("gone"),
    },
    {
      by: "as_of",
      params: () => ({ mode: "as_of", table: "Pantry.jars", row: at.row, as_of: NOW }),
      twin: () => ({ mode: "as_of", table: "Pantrx.jars", row: NONE.row, as_of: NOW }),
      frozen: each("gone"),
    },
    {
      by: "changes of a table",
      params: () => ({ mode: "changes", table: "Pantry.jars", since: 0 }),
      twin: () => ({ mode: "changes", table: "Pantrx.jars", since: 0 }),
      frozen: each("gone"),
    },
  ],
  sql: [
    {
      by: "table",
      params: () => ({ sql: "SELECT what FROM Pantry.jars" }),
      twin: () => ({ sql: "SELECT what FROM Pantrx.jars" }),
      frozen: each("gone"),
    },
  ],
  lookup: [
    {
      by: "table",
      params: () => ({ about: "Pantry.jars" }),
      twin: () => ({ about: "Pantrx.jars" }),
      frozen: each("gone"),
    },
    {
      by: "words",
      params: () => ({ about: "jars" }),
      frozen: each((a) => {
        expect(JSON.stringify(a)).not.toMatch(/Pantry|saffron/);
        expect(JSON.stringify(a)).not.toContain(at.slot);
      }),
    },
  ],
  pending: [
    { by: "list", params: () => ({ status: "all" }), frozen: each("silent") },
    {
      by: "list of the slot",
      params: () => ({ slot: "Pantry" }),
      twin: () => ({ slot: "Pantrx" }),
      frozen: each("gone"),
    },
    {
      by: "item",
      params: () => ({ id: at.item }),
      twin: () => ({ id: NONE.item }),
      frozen: each("gone"),
    },
    {
      by: "item of a privacy deletion in the slot",
      params: () => ({ id: at.privacy }),
      twin: () => ({ id: NONE.item }),
      frozen: each("gone"),
    },
  ],
  "policy.get": [
    {
      by: "slot",
      params: () => ({ slot: "Pantry" }),
      twin: () => ({ slot: "Pantrx" }),
      frozen: each("gone"),
      control: answered,
    },
  ],
  // No linked tables here: what these answer is of the tenant's channels, no slot in it.
  "channels.list": [
    {
      by: "tenant",
      params: () => ({}),
      frozen: each((a) => expect(tracesIn(a)).toEqual([])),
      control: () => {},
    },
  ],
  "channels.tables": [
    {
      by: "channel",
      params: () => ({ channel: "none" }),
      frozen: each((a) => expect(tracesIn(a)).toEqual([])),
      control: () => {},
    },
  ],
  sources: [
    { by: "list", params: () => ({}), frozen: each("silent") },
    { by: "search", params: () => ({ mode: "search", q: "saffron" }), frozen: each("silent") },
    {
      by: "list of the slot",
      params: () => ({ slot: "Pantry" }),
      twin: () => ({ slot: "Pantrx" }),
      frozen: each("gone"),
    },
    {
      by: "source",
      params: () => ({ mode: "get", id: at.source }),
      twin: () => ({ mode: "get", id: NONE.source }),
      frozen: each("gone"),
    },
  ],
  skills: [{ by: "list", params: () => ({}), frozen: each("silent"), control: answered }],
  deletion_preview: [
    {
      by: "the slot again",
      params: () => ({ kind: "slot", slot_id: at.slot }),
      twin: () => ({ kind: "slot", slot_id: NONE.slot }),
      frozen: each("gone"),
    },
    {
      by: "a source of it",
      params: () => ({ kind: "privacy", sources: [at.source] }),
      twin: () => ({ kind: "privacy", sources: [NONE.source] }),
      frozen: each("gone"),
    },
    {
      by: "a privacy deletion's handle from before",
      params: () => ({ confirm: at.handle }),
      frozen: each((a) => {
        expect(a).toMatchObject({ refused: "invalid_argument", param: "confirm" });
        expect(tracesIn(a)).toEqual([]);
      }),
    },
  ],
  delete: [
    {
      by: "a privacy deletion's handle from before",
      params: () => ({ confirm: at.handle }),
      frozen: each((a) => {
        expect(a).toMatchObject({ refused: "invalid_argument", param: "confirm" });
        expect(tracesIn(a)).toEqual([]);
      }),
      changes: true,
      // The slot is back as it was, the handle with it: confirmed by the first, replayed to the others.
      control: answered,
    },
  ],
  write: [
    {
      by: "table",
      params: () => writeTo("Pantry.jars"),
      twin: () => writeTo("Pantrx.jars"),
      frozen: each("gone"),
      changes: true,
      control: answered,
    },
  ],
  resolve: [
    {
      by: "item",
      params: () => ({ id: at.item, decision: "reject" }),
      twin: () => ({ id: NONE.item, decision: "reject" }),
      frozen: each("gone"),
      changes: true,
      // The first caller rejects it; the others find it closed.
      control: (a) => expect(a["refused"] ?? "item_closed").toBe("item_closed"),
    },
    {
      by: "a privacy deletion in the slot, cancelled",
      params: () => ({ id: at.privacy, decision: "cancel" }),
      twin: () => ({ id: NONE.item, decision: "cancel" }),
      frozen: each("gone"),
      changes: true,
      control: (a) => expect(a["refused"] ?? "item_closed").toBe("item_closed"),
    },
  ],
  schema_draft: [
    {
      // Its name is the one thing told, to the user session only.
      by: "a new slot of its name",
      params: () => ({
        document: { slot: "pantry", base_version: null, timezone: "UTC", tables: [TABLE] },
      }),
      frozen: {
        all: (a) => {
          expect(a["refused"]).toBe("validation_failed");
          expect(JSON.stringify(a)).toContain("duplicate_name");
          expect(JSON.stringify(a)).not.toContain(at.deletion);
        },
        // It creates no slot, whatever the name.
        only: (a) =>
          expect(a).toMatchObject({ refused: "insufficient_scope", required_scope: "all_slots" }),
        user: (a) =>
          expect(a).toMatchObject({
            refused: "invalid_argument",
            reason: "name_pending_deletion",
            deletion: at.deletion,
          }),
      },
      changes: true,
      control: (a) => {
        expect(a).toHaveProperty("refused");
        expect(JSON.stringify(a)).not.toContain("name_pending_deletion");
      },
    },
    {
      by: "a change of the slot",
      params: () => draftOf("Pantry"),
      twin: () => draftOf("Pantrx"),
      frozen: each("gone"),
      changes: true,
      control: answered,
    },
  ],
  "connections.issue": [
    {
      by: "a range naming the slot",
      params: () => ({ name: `c${++tasks}`, scopes: ["saveslot.read"], slots: [at.slot] }),
      twin: () => ({ name: `c${++tasks}`, scopes: ["saveslot.read"], slots: [NONE.slot] }),
      frozen: userOnly("gone"),
      changes: true,
      control: answered,
    },
  ],
  "connections.list": [
    {
      // As with a removed slot: left out of the ranges that list it, which stay ranges.
      by: "list",
      params: () => ({}),
      frozen: userOnly((a) => {
        expect(tracesIn(a)).toEqual([]);
        expect(a.connections.find((c: Loose) => c.id === at.other)).toMatchObject({ slots: [] });
      }),
    },
  ],
  "connections.update": [
    {
      by: "a range naming the slot",
      params: () => ({ id: at.wide, slots: [at.slot] }),
      twin: () => ({ id: at.wide, slots: [NONE.slot] }),
      frozen: userOnly("gone"),
      changes: true,
      control: answered,
    },
  ],
  "connections.revoke": [
    {
      // Of the connection, which is there: revoked, the slot left out of its range.
      by: "a connection limited to the slot",
      params: () => ({ id: at.other }),
      frozen: userOnly((a) => {
        expect(a).toMatchObject({ id: at.other, state: "revoked", slots: [] });
        expect(tracesIn(a)).toEqual([]);
      }),
      changes: true,
      control: answered,
    },
  ],
  "slots.remove": [
    {
      by: "slot",
      params: () => ({ slot_id: at.slot }),
      twin: () => ({ slot_id: NONE.slot }),
      frozen: userOnly("gone"),
      changes: true,
      control: (a) => expect(a).toMatchObject({ reason: "slot_not_empty" }),
    },
  ],
  // Made by the test itself, between the two rounds: a connection's is refused here.
  "slots.cancel_deletion": [
    {
      by: "its deletion",
      params: () => ({ deletion: at.deletion }),
      frozen: { all: "scope", only: "scope", user: () => {} },
      changes: true,
      control: (a) => expect(a).toMatchObject({ deletion: at.deletion }),
    },
  ],
  "slots.list_deletions": [
    {
      by: "list",
      params: () => ({ kind: "slot", state: "pending" }),
      frozen: userOnly((a) => {
        expect(a.deletions).toHaveLength(1);
        expect(a.deletions[0]).toMatchObject({ deletion: at.deletion, slot_id: at.slot });
      }),
      control: (a) => expect(a.deletions).toEqual([]),
    },
  ],
  "deletions.overdue": [
    { by: "tenant", params: () => ({}), frozen: userOnly("silent"), control: answered },
  ],
  "policy.set": [
    {
      by: "slot",
      params: () => ({ slot: "Pantry", undo_revoke_others: "user_confirms" }),
      twin: () => ({ slot: "Pantrx", undo_revoke_others: "user_confirms" }),
      frozen: userOnly("gone"),
      changes: true,
      control: answered,
    },
  ],
  "reads.list": [
    { by: "list", params: () => ({}), frozen: userOnly("silent") },
    {
      by: "each reader's latest",
      params: () => ({ per_connection: 50 }),
      frozen: userOnly("silent"),
    },
    {
      by: "list of the slot",
      params: () => ({ slot: "Pantry" }),
      twin: () => ({ slot: "Pantrx" }),
      frozen: userOnly("gone"),
    },
  ],
  activity: [
    {
      by: "feed",
      params: () => ({}),
      frozen: each(confirmationOnly),
      control: (a) => expect(entriesOf(a).length).toBeGreaterThan(1),
    },
    {
      by: "feed of the slot, by ID",
      params: () => ({ slot: at.slot }),
      frozen: each(confirmationOnly),
      control: (a) => expect(entriesOf(a).length).toBeGreaterThan(1),
    },
    {
      by: "feed of the slot, by name",
      params: () => ({ slot: "Pantry" }),
      twin: () => ({ slot: "Pantrx" }),
      frozen: each("gone"),
    },
    {
      by: "tables",
      params: () => ({ mode: "tables", slot: at.slot }),
      twin: () => ({ mode: "tables", slot: NONE.slot }),
      frozen: each("gone"),
    },
  ],
  // Counts of the log and positions, whatever the slot: nothing named.
  "log.verify": [
    { by: "tenant", params: () => ({}), frozen: userOnly("silent"), control: answered },
  ],
  "log.end": [{ by: "tenant", params: () => ({}), frozen: userOnly("silent"), control: answered }],
  "values.repair": [
    { by: "tenant", params: () => ({}), frozen: userOnly("silent"), control: answered },
  ],
  // The control database's names, with nothing of a slot; not served in the local mode at all
  // (packages/daemon/src/server-contract.test.ts).
  "tenants.list": [],
  "tenants.rename": [],
  // Streamed, not one answer (`runExport`): its placeholders are held by store-pglite's
  // slot-deletion-apply.test.ts, its scope by `kernelCall` as every user session's operation.
  export: [],
  // Server mode only, and never within a use of the tenant (`SharingOperations`, not `runOperation`):
  // a slot that is frozen is held by service's artifacts/share-access.test.ts and share.test.ts.
  "artifact.shares": [],
  "artifact.share": [],
  "artifact.share_preview": [],
  "artifact.unshare": [],
  // In service's artifacts/publishing.test.ts.
  "artifact.link": [],
  "artifact.reset_link": [],
  "artifact.publish": [],
  "artifact.unpublish": [],
  "shared.list": [],
  "shared.evaluate": [],
  "shared.open": [],
  "artifact.catalog": [
    { by: "block types", params: () => ({}), frozen: each("silent"), control: answered },
  ],
  "artifact.list": [
    {
      by: "list",
      params: () => ({}),
      frozen: { all: "silent", only: "silent", user: sourceRemoved },
    },
  ],
  "artifact.get": [
    {
      by: "Artifact",
      params: () => ({ artifact: at.artifact }),
      twin: () => ({ artifact: NONE.artifact }),
      frozen: kept((a) => {
        expect(a.artifact).toMatchObject({ slot: at.slot, health: "source_removed" });
        expect(a.artifact).not.toHaveProperty("slot_name");
      }),
    },
  ],
  "artifact.evaluate": [
    {
      by: "Artifact",
      params: () => ({ artifact: at.artifact }),
      twin: () => ({ artifact: NONE.artifact }),
      frozen: kept(sourceRemoved),
    },
  ],
  "artifact.health": [
    {
      by: "Artifact",
      params: () => ({ artifact: at.artifact }),
      twin: () => ({ artifact: NONE.artifact }),
      frozen: kept((a) => expect(a).toEqual({ health: "source_removed" })),
      control: answered,
    },
  ],
  "artifact.create": [
    {
      by: "slot, by name",
      params: () => ({ slot: "Pantry", spec: { ...SPEC, title: `Shelf ${++tasks}` } }),
      twin: () => ({ slot: "Pantrx", spec: { ...SPEC, title: `Shelf ${++tasks}` } }),
      frozen: each("gone"),
      changes: true,
      control: answered,
    },
    {
      by: "slot, by ID",
      params: () => ({ slot: at.slot, spec: { ...SPEC, title: `Shelf ${++tasks}` } }),
      twin: () => ({ slot: NONE.slot, spec: { ...SPEC, title: `Shelf ${++tasks}` } }),
      frozen: each("gone"),
      changes: true,
      control: answered,
    },
  ],
  "artifact.update": [
    {
      by: "Artifact",
      params: () => ({
        artifact: at.artifact,
        base_rev: at.token,
        spec: { ...SPEC, title: `Shelf ${++tasks}` },
      }),
      twin: () => ({ artifact: NONE.artifact, base_rev: at.token, spec: SPEC }),
      frozen: each("gone"),
      changes: true,
      // The first caller changes it; the others' revision is outdated.
      control: (a) => expect(a["refused"] ?? "artifact_outdated").toBe("artifact_outdated"),
    },
  ],
  "artifact.restore": [
    {
      by: "Artifact",
      params: () => ({ artifact: at.artifact, base_rev: at.token, to_rev: 1 }),
      twin: () => ({ artifact: NONE.artifact, base_rev: at.token, to_rev: 1 }),
      frozen: each("gone"),
      changes: true,
      control: (a) => expect(a["reason"]).not.toBe("artifact"),
    },
  ],
  "artifact.delete": [
    {
      by: "Artifact",
      params: () => ({ artifact: at.doomed, base_rev: at.doomedToken }),
      twin: () => ({ artifact: NONE.artifact, base_rev: at.doomedToken }),
      // The user session's own: deleted, as an Artifact of a removed slot is.
      frozen: kept((a) => {
        expect(a.artifact).toMatchObject({ id: at.doomed });
        expect(a.artifact).not.toHaveProperty("slot_name");
      }),
      changes: true,
      // Deleted in the grace period: gone, and to the user session the same request replayed.
      control: (a, who) =>
        expect(a).toMatchObject(
          who === "user" ? { replayed: true } : { refused: "not_found", reason: "artifact" },
        ),
    },
  ],
};

/** `twin`'s refusal with what it names written as the probe's, so that the two can be equal. */
const asProbe = (twin: unknown, p: Probe): unknown => {
  let text = JSON.stringify(twin)
    .replaceAll("Pantrx", "Pantry")
    .replaceAll("pantrx", "pantry")
    .replaceAll("jarz", "jars");
  const [mine, theirs] = [JSON.stringify(p.params()), JSON.stringify(p.twin?.() ?? {})];
  for (const [k, none] of Object.entries(NONE)) {
    const id = k === "item" && mine.includes(at.privacy) ? at.privacy : at[k as keyof typeof NONE];
    if (theirs.includes(none)) text = text.replaceAll(none, id);
  }
  return JSON.parse(text);
};

const probes = (Object.keys(PROBES) as Operation[]).flatMap((operation) =>
  PROBES[operation].flatMap((p) =>
    WHO.map((who) => ({ operation, by: p.by, who, p, name: `${operation}, ${p.by}: ${who}` })),
  ),
);

async function control(x: (typeof probes)[number]): Promise<void> {
  const a = await call(callers[x.who], x.operation, x.p.params());
  if (x.p.frozen[x.who] === "scope") {
    expect(a).toMatchObject({ refused: "insufficient_scope", required_scope: "user_session" });
    return;
  }
  if (x.p.control !== undefined) return x.p.control(a, x.who);
  expect(a).not.toHaveProperty("refused");
  expect(tracesIn(a)).not.toEqual([]);
}

const principal = async (token: string): Promise<Principal> => {
  const p = await authenticate({ credentials, tenant: t, authorization: `Bearer ${token}` });
  if (!("kind" in p)) throw new Error(p.reason);
  return p;
};

beforeAll(async () => {
  await initLocalHome({ home, backend: testBackend(), lock: osFileLock, now: NOW });
  const r = await openLocalTenant({ home, backend: testBackend() });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  credentials = await Credentials.load(home);
  cursors = await CursorKeys.open(home);
  callers.user = await principal(readFileSync(sessionFile(home), "utf8").trim());
  const done = async (operation: Operation, body: unknown): Promise<Loose> => {
    const a = await call(callers.user, operation, body);
    if (a["refused"] !== undefined) throw new Error(`${operation}: ${JSON.stringify(a)}`);
    return a;
  };
  for (const slot of ["Pantry", "Cellar"]) {
    const d = await done("schema_draft", {
      document: {
        slot,
        base_version: null,
        timezone: "UTC",
        tables: [slot === "Pantry" ? TABLE : { ...TABLE, name: "bottles" }],
      },
    });
    if (slot === "Pantry") at.slot = d.slot_id;
  }
  const wrote = async (what: string) => {
    const w = await done("write", {
      sv: 1,
      evidence: [{ kind: "user_message", text: `${what} on the shelf` }],
      ops: [{ intent: "insert", table: "Pantry.jars", set: { what } }],
    });
    const s = await done("sources", { mode: "search", q: what });
    return { row: w.ops[0].target.row as string, source: s.sources[0].id as string };
  };
  ({ row: at.row, source: at.source } = await wrote("saffron"));
  const doomed = await wrote("mustard");
  await done("write", {
    sv: 1,
    ops: [{ intent: "insert", table: "Cellar.bottles", set: { what: "cider" } }],
  });
  const scopes = [
    "saveslot.read",
    "saveslot.write",
    "saveslot.schema",
    "saveslot.delete",
    "saveslot.artifact",
  ];
  const wide = await done("connections.issue", { name: "all", scopes });
  at.wide = wide.id;
  callers.all = await principal(wide.token);
  callers.only = await principal(
    (await done("connections.issue", { name: "only", scopes, slots: ["Pantry"] })).token,
  );
  at.other = (await done("connections.issue", { name: "other", scopes, slots: ["Pantry"] })).id;
  // An item open in the slot: a change that waits for a confirmation.
  await done("policy.set", { slot: "Pantry", auto_apply: [] });
  at.draft = (await done("schema_draft", draftOf("Pantry"))).draft;
  at.item = (await done("pending", { slot: "Pantry" })).items[0].id;
  for (const which of ["artifact", "doomed"] as const) {
    const a = (await done("artifact.create", { slot: "Pantry", spec: { ...SPEC, title: which } }))
      .artifact;
    at[which] = a.id;
    at[which === "artifact" ? "token" : "doomedToken"] = a.rev_token;
  }
  // A privacy deletion in the slot, in its own grace period.
  const p = await done("deletion_preview", { kind: "privacy", sources: [doomed.source] });
  at.privacy = (await done("delete", { confirm: p.confirm })).deletion.id;
  at.handle = (await done("deletion_preview", { kind: "privacy", sources: [at.source] })).confirm;
}, T);

afterAll(async () => {
  await closeLocalTenant(t);
  rmSync(root, { recursive: true, force: true });
}, T);

describe("before the confirmation: each read reaches the slot", () => {
  for (const x of probes.filter((y) => y.p.changes !== true)) it(x.name, () => control(x), T);
});

describe("in the grace period", () => {
  beforeAll(async () => {
    const v = await call(callers.user, "deletion_preview", { kind: "slot", slot_id: at.slot });
    const r = await call(callers.user, "delete", { confirm: v.confirm });
    at.deletion = r.deletion.id;
    at.slotHandle = v.confirm;
  }, T);

  // The handle that confirmed it, and one no service issued: the same to a connection.
  for (const operation of ["deletion_preview", "delete"] as const)
    for (const who of WHO)
      it(`${operation}, the whole slot's handle after its confirmation: ${who}`, async () => {
        const a = await call(callers[who], operation, { confirm: at.slotHandle });
        if (who === "user" && operation === "delete") {
          expect(a).toMatchObject({ replayed: true, deletion: { id: at.deletion } });
          return;
        }
        if (who === "user") {
          expect(a).toMatchObject({ refused: "handle_expired", deletion: at.deletion });
          return;
        }
        expect(a).toMatchObject({ refused: "invalid_argument", param: "confirm" });
        const never = `${(at.slotHandle as string).slice(0, -43)}${"A".repeat(43)}`;
        expect(a).toEqual(await call(callers[who], operation, { confirm: never }));
        expect(tracesIn(a)).toEqual([]);
      });

  // Past both expiries, neither carried out: their IDs and due times, nothing of the slot.
  it("deletions.overdue, once due: the user session is told of the deletions, not of the slot", async () => {
    const a = await call(callers.user, "deletions.overdue", {}, "2026-12-20T09:00:00.000Z");
    expect(a.deletions.map((d: Loose) => [d.kind, d.deletion]).sort()).toEqual([
      ["privacy", at.privacy],
      ["slot", at.deletion],
    ]);
    expect(tracesIn(a).sort()).toEqual([at.privacy, at.deletion].sort());
    for (const who of ["all", "only"] as const)
      expect(
        tracesIn(await call(callers[who], "deletions.overdue", {}, "2026-12-20T09:00:00.000Z")),
      ).toEqual([]);
  });

  for (const x of probes) {
    it(
      x.name,
      async () => {
        const expected = x.p.frozen[x.who];
        // The one cancellation the table has is the next round's beginning.
        if (x.operation === "slots.cancel_deletion" && x.who === "user") return;
        const a = await call(callers[x.who], x.operation, x.p.params());
        if (expected === "scope") {
          expect(a).toMatchObject({
            refused: "insufficient_scope",
            required_scope: "user_session",
          });
          expect(tracesIn(a)).toEqual([]);
        } else if (expected === "silent") {
          expect(a).not.toHaveProperty("refused");
          expect(tracesIn(a)).toEqual([]);
        } else if (expected === "gone") {
          // Of the refusals that say something is not there: not a call that is malformed anyway.
          expect(["unknown_table", "not_found", "sql_rejected"]).toContain(a["refused"]);
          const twin = await call(callers[x.who], x.operation, x.p.twin?.());
          expect(a).toEqual(asProbe(twin, x.p));
        } else expected(a);
      },
      T,
    );
  }
});

describe("after the cancellation: each call reaches the slot again", () => {
  beforeAll(async () => {
    const r = await call(callers.user, "slots.cancel_deletion", { deletion: at.deletion });
    expect(r).not.toHaveProperty("refused");
  }, T);

  for (const x of probes) it(x.name, () => control(x), T);
});
