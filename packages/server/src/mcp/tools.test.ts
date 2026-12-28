// The MCP tools against the contract: the tools of one operation together take its parameters
// (04-contract-types, read from the spec itself), each one exposed, filled in from a tool's own,
// set by a tool, or named as not exposed (05-surfaces «Differences between MCP and the contract»),
// so a parameter added to the contract fails here until a tool takes it or says why not; a tool's
// examples hold to its own schema; every schema is in the strict dialect (05 §2); a sentence
// naming another tool appears only when that tool is listed (05 §9); a call of a tool the
// credential has no scope for is found before the SDK (05 §1).

import { readFileSync } from "node:fs";
import {
  LINKED_TOOLS,
  NOT_IN_THIS_VERSION,
  SLOT_DOCUMENT_GUIDE,
  TOOL_LISTED_WITH,
  TOOL_SCOPES,
  toolsOfScopes,
  WRITE_TOOL_PARAMS,
  wordsText,
} from "@fluxvita/saveslot-contract";
import { ContractError, type Principal } from "@fluxvita/saveslot-service";
import { fromJsonSchema, type JsonSchemaType } from "@modelcontextprotocol/server";
import { expect, describe as group, it } from "vitest";
import { boundaryNumber } from "./boundary.ts";
import {
  createMcpAdapter,
  missingScope,
  namedBack,
  sdkHeaders,
  withExample,
  withSegmentKeys,
} from "./handler.ts";
import { renderError } from "./render.ts";
import { compose, EFFECT } from "./texts.ts";
import {
  describe,
  notTaken,
  TOOLS,
  type Tool,
  type ToolName,
  toolsFor,
  WITHHELD_WHY,
  withheldWhy,
} from "./tools.ts";
import { UNTRUSTED_FIELDS } from "./untrusted-fields.ts";

const SPEC = readFileSync(
  new URL("../../../../docs/zh-CN/spec/04-contract-types.md", import.meta.url),
  "utf8",
);

/** What a type extends: another, less some of its fields (`Omit<X, "a" | "b">`). */
interface Ext {
  readonly name: string;
  readonly omit: readonly string[];
}

/**
 * The spec's TypeScript: each interface's top-level fields and what it extends, and each union
 * of interfaces (`type X = A | B`).
 */
function interfaces(md: string): Map<string, { fields: string[]; extends: Ext[] }> {
  const out = new Map<string, { fields: string[]; extends: Ext[] }>();
  for (const block of md.matchAll(/```ts\n([\s\S]*?)```/g)) {
    const lines = (block[1] ?? "").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const union = /^type (\w+) = (\w+(?: \| \w+)+);/.exec(lines[i] ?? "");
      if (union !== null) {
        const parts = (union[2] ?? "").split(" | ").map((name) => ({ name, omit: [] }));
        out.set(union[1] ?? "", { fields: [], extends: parts });
        continue;
      }
      const head = /^interface (\w+)(?: extends (.+?))? \{(.*)$/.exec(lines[i] ?? "");
      if (head === null) continue;
      const fields: string[] = [];
      const inline = head[3] ?? "";
      if (inline.includes("}")) {
        for (const f of inline.matchAll(/(\w+)\??:/g)) fields.push(f[1] ?? "");
      } else {
        for (i++; i < lines.length && !/^\}/.test(lines[i] ?? ""); i++) {
          const f = /^ {2}(\w+)\??:/.exec(lines[i] ?? "");
          if (f !== null) fields.push(f[1] ?? "");
        }
      }
      const ext: Ext[] = [];
      for (const m of (head[2] ?? "").matchAll(/Omit<(\w+), ([^>]+)>|(\w+)/g)) {
        if (m[1] !== undefined) {
          ext.push({
            name: m[1],
            omit: [...(m[2] ?? "").matchAll(/"(\w+)"/g)].map((x) => x[1] ?? ""),
          });
        } else if (m[3] !== undefined) ext.push({ name: m[3], omit: [] });
      }
      out.set(head[1] ?? "", { fields, extends: ext });
    }
  }
  return out;
}

const SPEC_TYPES = interfaces(SPEC);

/** Every parameter of an interface or union, with what it extends. */
function paramsOf(name: string): Set<string> {
  const t = SPEC_TYPES.get(name);
  if (t === undefined) throw new Error(`${name} is not in 04-contract-types`);
  return new Set([
    ...t.fields,
    ...t.extends.flatMap((e) => [...paramsOf(e.name)].filter((p) => !e.omit.includes(p))),
  ]);
}

const paramsType = (operation: string) =>
  `${operation.replace(/(^|[_.])(\w)/g, (_, __, c: string) => c.toUpperCase())}Params`;

/**
 * The parameters of an operation. `DeletionPreviewParams` is written as a union of intersections,
 * which the parser does not read: its fields are taken from its own block of the spec, a field
 * two branches write (`kind`) once.
 */
function contractOf(operation: string): Set<string> {
  if (operation !== "deletion_preview") return paramsOf(paramsType(operation));
  const block = /type DeletionPreviewParams =\n([\s\S]*?)\n\n/.exec(SPEC)?.[1] ?? "";
  const own = [...new Set([...block.matchAll(/^ {6}(\w+)\??:/gm)].map((m) => m[1] ?? ""))];
  expect(own.sort()).toEqual(["confirm", "kind", "rows", "slot_id", "sources"]);
  return new Set([...paramsOf("CommonParams"), ...paramsOf("PageParams"), ...own]);
}

group("a parameter said in full on one tool (05 §9)", () => {
  // Another tool's same parameter points to it only when that tool is listed; else in full.
  const param = (p: Principal, tool: ToolName, name: string): string => {
    const tools = toolsFor(p, { linked: false });
    const t = tools.find((x) => x.name === tool);
    const d = t === undefined ? undefined : describe(t, new Set(tools.map((x) => x.name)));
    const props = (d?.inputSchema as { properties?: Record<string, { description?: string }> })
      ?.properties;
    return props?.[name]?.description ?? "";
  };
  const as = (scopes: Principal["scopes"], scoped: boolean): Principal => ({
    kind: "connection",
    actor: `ci_${"1".repeat(16)}`,
    scopes,
    visibility: scoped ? { kind: "scoped", slots: [] } : { kind: "all" },
  });
  const rws: Principal["scopes"] = ["saveslot.read", "saveslot.write", "saveslot.schema"];

  it("idempotency_key and sv of the other writes point to record_write when it is listed", () => {
    for (const tool of ["record_undo", "record_upsert", "pending_resolve"] as const)
      expect(param(as(rws, false), tool, "idempotency_key"), tool).toBe("As in record_write.");
    expect(param(as(rws, false), "record_upsert", "sv")).toBe("As in record_write.");
    expect(param(as(rws, false), "record_write", "idempotency_key")).toContain(
      "Normally not given (same content, same write)",
    );
    // Without saveslot.write there is no record_write: pending_resolve says it in full.
    const schemaOnly = as(["saveslot.read", "saveslot.schema"], false);
    expect(param(schemaOnly, "pending_resolve", "idempotency_key")).toContain(
      "Normally not given (same content, same write)",
    );
  });

  it("slot_change's idempotency_key points to slot_create, listed wherever slot_change is", () => {
    expect(param(as(rws, false), "slot_change", "idempotency_key")).toBe("As in slot_create.");
    const all = ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.delete"] as const;
    for (let mask = 0; mask < 1 << all.length; mask++)
      for (const scoped of [false, true]) {
        const p = as(
          all.filter((_, i) => (mask & (1 << i)) !== 0),
          scoped,
        );
        const names = toolsFor(p, { linked: false }).map((t) => t.name);
        if (names.includes("slot_change"))
          expect(names, `${mask} ${scoped}`).toContain("slot_create");
      }
  });
});

group("slot_create's document: read on demand (05 §9)", () => {
  it("slot_create says to read the built-in guide first; slot_change points to it", () => {
    const p: Principal = {
      kind: "connection",
      actor: `ci_${"1".repeat(16)}`,
      scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
      visibility: { kind: "all" },
    };
    const tools = toolsFor(p, { linked: false });
    const names = new Set(tools.map((x) => x.name));
    const doc = (name: string) => {
      const t = tools.find((x) => x.name === name) as Tool;
      const d = describe(t, names) as unknown as {
        inputSchema: { properties: Record<string, { description: string }> };
      };
      return d.inputSchema.properties["document"]?.description ?? "";
    };
    expect(doc("slot_create")).toBe(
      'First read how it is written: skill_read with `id: "slot-document"`; then give the whole document as it says.',
    );
    expect(doc("slot_change")).toContain('Otherwise as skill_read `id: "slot-document"` gives it.');
    // The guide is readable wherever slot_create or slot_change is listed: all three need
    // saveslot.schema, for every scope and range.
    const all = [
      "saveslot.read",
      "saveslot.write",
      "saveslot.schema",
      "saveslot.delete",
      "saveslot.artifact",
    ] as const;
    for (let mask = 0; mask < 1 << all.length; mask++)
      for (const scoped of [false, true])
        for (const linked of [false, true]) {
          const listed = toolsFor(
            {
              ...p,
              scopes: all.filter((_, i) => (mask & (1 << i)) !== 0),
              visibility: scoped ? { kind: "scoped", slots: [] } : { kind: "all" },
            } as Principal,
            { linked },
          ).map((x) => x.name);
          if (listed.includes("slot_create") || listed.includes("slot_change"))
            expect(listed, `${mask} ${scoped} ${linked}`).toContain("skill_read");
        }
  });
});

group("each tool's parameters are its operation's", () => {
  it("the spec's interfaces are read (the parser finds what it is checked on)", () => {
    expect([...paramsOf("CommonParams")]).toEqual(["task"]);
    expect([...paramsOf("PageParams")].sort()).toEqual(["cursor", "limit"]);
    expect(paramsOf("QueryParams").has("valid_during")).toBe(true);
    // A union, and an Omit<…> among what an interface extends.
    expect(paramsOf("HistoryParams").has("since")).toBe(true);
    expect(paramsOf("ResolveParams").has("evidence_by_field")).toBe(true);
    expect(paramsOf("ResolveParams").has("evidence_refs")).toBe(false);
  });

  /** What a tool does with its operation's parameters: those it exposes, fills, sets or withholds. */
  const coveredBy = (tool: Tool, contract: ReadonlySet<string>) => [
    ...Object.keys(tool.params).filter((p) => contract.has(p)),
    ...(tool.fills ?? []),
    ...(tool.fixed ?? []),
    ...Object.keys(tool.withheld),
  ];

  it.each(TOOLS.map((t) => [t.name, t] as const))(
    "%s: every parameter is its operation's or fills one; what it sets or withholds is the operation's",
    (_, tool) => {
      const contract = contractOf(tool.operation);
      const own = Object.keys(tool.params).filter((p) => !contract.has(p));
      // A parameter that is not the operation's is the tool's own, and fills one that is.
      expect({ own: own.length > 0 && (tool.fills ?? []).length === 0 ? own : [] }).toEqual({
        own: [],
      });
      for (const [what, xs] of [
        ["fills", tool.fills ?? []],
        ["fixed", tool.fixed ?? []],
        // A path inside a parameter (`ops/*/evidence`) is checked where it is refused.
        ["withheld", Object.keys(tool.withheld).filter((k) => !k.includes("/"))],
      ] as const) {
        expect({ [what]: xs.filter((p) => !contract.has(p)) }).toEqual({ [what]: [] });
      }
      expect(Object.keys(tool.params).filter((p) => Object.hasOwn(tool.withheld, p))).toEqual([]);
    },
  );

  it.each([...new Set(TOOLS.map((t) => t.operation))].map((o) => [o] as const))(
    "%s: its tools together take every parameter, or name it as not exposed",
    (operation) => {
      const contract = contractOf(operation);
      const covered = new Set(
        TOOLS.filter((t) => t.operation === operation).flatMap((t) => coveredBy(t, contract)),
      );
      expect({ neither: [...contract].filter((p) => !covered.has(p)) }).toEqual({ neither: [] });
    },
  );

  it.each(TOOLS.flatMap((t) => t.examples.map((e) => [t.name, e, t] as const)))(
    "%s: the example %j holds to the tool's schema",
    async (_, example, tool) => {
      const { inputSchema } = describe(tool, new Set(TOOLS.map((t) => t.name)));
      const schema = fromJsonSchema(inputSchema as unknown as JsonSchemaType);
      const r = await schema["~standard"].validate(example);
      expect(r.issues).toBeUndefined();
    },
  );

  // Every alternative at the top of an input schema is kept out, for every tool: a host connector
  // that clamps the arguments to the schema before the call reads each branch's `properties` as
  // closed and drops every argument a branch does not list (#315: a `oneOf` by `mode` on history
  // left only `mode`, and `table` was then missing). Which parameters go together is said in the
  // parameters' descriptions, and the operation refuses what does not (05 §2).
  it.each(TOOLS.map((t) => [t.name, t] as const))(
    "%s: no oneOf, anyOf, allOf, if or not at the top of the input schema",
    (_, tool) => {
      const { inputSchema } = describe(tool, new Set(TOOLS.map((t) => t.name)));
      const composed = ["oneOf", "anyOf", "allOf", "if", "then", "else", "not"].filter((k) =>
        Object.hasOwn(inputSchema, k),
      );
      expect(composed).toEqual([]);
    },
  );

  it("history: a tool a mode, each taking its own parameters, the points in record time as strings (05 §2)", async () => {
    const r = `r_${"1".repeat(26)}`;
    const ok = async (name: ToolName, v: unknown) => {
      const { inputSchema } = describe(tool(name), new Set());
      const schema = fromJsonSchema(inputSchema as unknown as JsonSchemaType);
      return (await schema["~standard"].validate(v)).issues === undefined;
    };
    expect(await ok("history_show", { table: "personal_finance.expenses", row: r })).toBe(true);
    expect(await ok("history_show", { table: "t", row: r, expand_sources: true })).toBe(true);
    expect(await ok("history_as_of", { table: "t", row: r, as_of: "task:x" })).toBe(true);
    expect(await ok("history_changes", { table: "t", since: "my_last_read" })).toBe(true);
    // Each holds its required parameters and their types.
    expect(await ok("history_changes", { table: "t" })).toBe(false);
    expect(await ok("history_as_of", { table: "t", row: r })).toBe(false);
    expect(await ok("history_as_of", { table: "t", row: r, as_of: { task: "x" } })).toBe(false);
    for (const name of ["history_show", "history_as_of", "history_changes"] as const) {
      expect(Object.keys(tool(name).params)).not.toContain("mode");
    }
    // The points as the operation takes them: an operation number, what a read or a task saw.
    const to = (name: ToolName, args: Record<string, unknown>) =>
      tool(name).toContract?.(args).params;
    expect(to("history_as_of", { table: "t", row: r, as_of: "#41" })).toEqual({
      table: "t",
      row: r,
      mode: "as_of",
      as_of: 41,
    });
    expect(to("history_as_of", { table: "t", row: r, as_of: "read:rd_x" })?.["as_of"]).toEqual({
      read: "rd_x",
    });
    expect(to("history_as_of", { table: "t", row: r, as_of: "task:wk" })?.["as_of"]).toEqual({
      task: "wk",
    });
    // Spaces around a point are not part of it, whichever kind it is.
    expect(to("history_as_of", { table: "t", row: r, as_of: " read:rd_x " })?.["as_of"]).toEqual({
      read: "rd_x",
    });
    expect(to("history_as_of", { table: "t", row: r, as_of: " task:wk" })?.["as_of"]).toEqual({
      task: "wk",
    });
    expect(
      to("history_as_of", { table: "t", row: r, as_of: "2026-11-03T21:05:00Z" })?.["as_of"],
    ).toBe("2026-11-03T21:05:00Z");
    expect(to("history_changes", { table: "t", since: "my_last_read", until: "57" })).toEqual({
      table: "t",
      mode: "changes",
      since: "my_last_read",
      until: 57,
    });
    expect(to("history_show", { table: "t", row: r })).toEqual({ table: "t", row: r });
  });

  it("slot_definition: changing a slot's schema goes through its document, a draft read by its ID (#375)", async () => {
    const all = new Set(TOOLS.map((t) => t.name));
    const withChange = describe(tool("slot_definition"), all);
    expect(withChange.description).toContain("slot_change");
    // Listed only where slot_change is (05 §1): the document is for changing a slot; the read
    // itself is saveslot.read's, as over HTTP.
    expect(tool("slot_definition").listedWith).toBe(tool("slot_change").scope);
    expect(tool("slot_definition").scope).toBe("saveslot.read");
    // A draft by its ID: the document with the IDs it was given, not the current version.
    const schema = fromJsonSchema(withChange.inputSchema as unknown as JsonSchemaType);
    const d = `d_${"1".repeat(16)}`;
    expect(
      (await schema["~standard"].validate({ slot: "ledger", draft: d })).issues,
    ).toBeUndefined();
    expect(tool("slot_definition").toContract?.({ slot: "ledger" }).params).toEqual({
      slot: "ledger",
      level: "schema",
    });
    expect(tool("slot_list").toContract?.({}).params).toEqual({ level: "list" });
    expect(tool("slot_describe").toContract?.({ tables: ["a.b"] }).params).toEqual({
      tables: ["a.b"],
      level: "table",
    });
  });

  it("a parameter that is not the tool's is refused, and what MCP does not expose inside one (05 §2)", () => {
    const of = (name: ToolName, v: Record<string, unknown>) => notTaken(tool(name), v);
    expect(of("record_read", { table: "t", position: 1 })).toBe("position");
    expect(of("slot_list", { level: "table" })).toBe("level");
    expect(of("deletion_preview", { sources: ["s_1"], confirm: "dc_x" })).toBe("confirm");
    expect(of("history_changes", { table: "t", since: "#1", mode: "changes" })).toBe("mode");
    // An op's acknowledge, revert, premises or evidence (an op's own is op_evidence); an evidence
    // segment's level, or a source_ref segment (MCP does not take it yet: 07-scope-v1).
    for (const k of ["acknowledge", "revert", "premises", "evidence"]) {
      expect(of("record_write", { ops: [{ table: "t" }, { table: "t", [k]: 1 }] })).toBe(
        `ops/1/${k}`,
      );
    }
    // An op's acknowledge is taken only as ["discard_unseen"]; `overwrite` is not exposed.
    expect(of("record_write", { ops: [{ table: "t", acknowledge: ["discard_unseen"] }] })).toBe(
      undefined,
    );
    for (const a of [["overwrite"], ["discard_unseen", "overwrite"], [], "discard_unseen"]) {
      expect(of("record_write", { ops: [{ table: "t", acknowledge: a }] }), String(a)).toBe(
        "ops/0/acknowledge",
      );
    }
    expect(
      of("record_write", { ops: [{ table: "t" }], evidence: [{ kind: "agent_note", level: "x" }] }),
    ).toBe("evidence/0/level");
    expect(
      of("record_write", { ops: [{ table: "t", evidence: [{ kind: "agent_note", level: "x" }] }] }),
    ).toBe("ops/0/evidence");
    expect(
      of("record_write", {
        ops: [{ table: "t" }],
        op_evidence: [{ op: 0, kind: "agent_note", text: "x", level: "x" }],
      }),
    ).toBe("op_evidence/0/level");
    const sourceRef = { kind: "source_ref", source: `s_${"1".repeat(16)}` };
    expect(
      of("record_write", { ops: [{ table: "t" }], op_evidence: [{ op: 0, ...sourceRef }] }),
    ).toBe("op_evidence/0/kind");
    for (const name of ["record_write", "record_undo", "record_upsert"] as const) {
      expect(of(name, { evidence: [{ kind: "user_message", text: "x" }, sourceRef] }), name).toBe(
        "evidence/1/kind",
      );
    }
    for (const name of ["record_undo", "record_upsert", "pending_resolve"] as const) {
      expect(of(name, { evidence: [{ kind: "user_message", text: "x", level: "x" }] }), name).toBe(
        "evidence/0/level",
      );
    }
    expect(of("record_upsert", { table: "t", records: [{ key: {}, external_key: {} }] })).toBe(
      "records/0/external_key",
    );
    // A record takes only key, set, intent and evidence_refs: its own table or row is refused, not
    // passed into the op by source key.
    expect(of("record_upsert", { table: "t", records: [{ key: {}, table: "other" }] })).toBe(
      "records/0/table",
    );
    expect(
      of("record_upsert", {
        table: "t",
        records: [
          { key: {}, set: {} },
          { key: {}, row: "r_1" },
        ],
      }),
    ).toBe("records/1/row");
    expect(
      of("record_upsert", {
        table: "t",
        records: [{ key: {}, set: {}, intent: "correct", evidence_refs: ["e1"] }],
      }),
    ).toBeUndefined();
    // A record's acknowledge: only ["discard_unseen"] (05 §2 "An op by source key").
    expect(
      of("record_upsert", {
        table: "t",
        records: [{ key: {}, set: {}, acknowledge: ["discard_unseen"] }],
      }),
    ).toBeUndefined();
    for (const a of [["overwrite"], ["discard_unseen", "overwrite"], []]) {
      expect(
        of("record_upsert", { table: "t", records: [{ key: {}, set: {}, acknowledge: a }] }),
        String(a),
      ).toBe("records/0/acknowledge");
    }
    // What the operation checks by the contract goes to it: a field it may take or refuse itself.
    expect(
      of("record_write", { ops: [{ table: "t", as: "p1", set: { anything: 1 } }] }),
    ).toBeUndefined();
    expect(
      of("record_read", { table: "t", where: [{ field: "a", op: "=", x: 1 }] }),
    ).toBeUndefined();
  });
});

group("each tool's arguments as its operation takes them (05 §2)", () => {
  const to = (name: ToolName, args: Record<string, unknown>) => tool(name).toContract?.(args);
  const r = `r_${"1".repeat(26)}`;

  it("record_read: valid_from and valid_to are valid_during; valid_to alone is refused", () => {
    expect(to("record_read", { table: "t", valid_from: "2026-11-01" })?.params).toEqual({
      table: "t",
      valid_during: ["2026-11-01", null],
    });
    expect(
      to("record_read", { table: "t", valid_from: "2026-11-01", valid_to: "2026-11-08" })?.params,
    ).toEqual({ table: "t", valid_during: ["2026-11-01", "2026-11-08"] });
    expect(() => to("record_read", { table: "t", valid_to: "2026-11-08" })).toThrow(
      expect.objectContaining({ code: "invalid_argument" }),
    );
    expect(to("record_read", { table: "t" })?.paramOf?.("valid_during/1")).toBe("valid_to");
  });

  it("record_write: premises at the top go into their op; clear is premises: []", () => {
    const out = to("record_write", {
      ops: [
        { intent: "insert", table: "plan.tasks", set: { title: "a" } },
        { intent: "update", table: "plan.tasks", row: r },
      ],
      premises: [
        { op: 0, table: "plan.releases", row: r, ver: "v1", fields: ["date"] },
        { op: 0, table: "plan.budget", entity: "e_1", valid_from: "2026-11-01" },
        { op: 1, clear: true },
      ],
    });
    expect(out?.params["ops"]).toEqual([
      {
        intent: "insert",
        table: "plan.tasks",
        set: { title: "a" },
        premises: [
          { table: "plan.releases", row: r, ver: "v1", fields: ["date"] },
          { table: "plan.budget", entity: "e_1", valid_during: ["2026-11-01", null] },
        ],
      },
      { intent: "update", table: "plan.tasks", row: r, premises: [] },
    ]);
    expect(out?.params).not.toHaveProperty("premises");
    // The operation's names for them, back as the tool's.
    expect(out?.paramOf?.("ops/0/premises/1/valid_during")).toBe("premises/1/valid_from");
    expect(out?.paramOf?.("ops/0/premises/0/ver")).toBe("premises/0/ver");
    expect(out?.paramOf?.("ops/1/set")).toBe("ops/1/set");
    // An op not in the request, or clear with a premise for the same op: refused.
    expect(() =>
      to("record_write", { ops: [{ table: "t" }], premises: [{ op: 1, table: "t", row: r }] }),
    ).toThrow(expect.objectContaining({ code: "invalid_argument" }));
    expect(() =>
      to("record_write", {
        ops: [{ table: "t" }],
        premises: [
          { op: 0, clear: true },
          { op: 0, table: "t", row: r },
        ],
      }),
    ).toThrow(expect.objectContaining({ code: "invalid_argument" }));
    // The contract's interval, or clear other than true: refused, named as sent.
    for (const [p, param] of [
      [
        { op: 0, table: "t", row: r, valid_during: ["2026-11-01", null] },
        "premises/0/valid_during",
      ],
      [{ op: 0, clear: false }, "premises/0/clear"],
    ] as const) {
      expect(() => to("record_write", { ops: [{ table: "t" }], premises: [p] }), param).toThrow(
        expect.objectContaining({ detail: expect.objectContaining({ param }) }),
      );
    }
    // Without premises: as sent.
    const plain = { ops: [{ table: "t" }] };
    expect(to("record_write", plain)?.params).toBe(plain);
  });

  it("deletion_preview: exactly one of sources and slot_id; null is not given", () => {
    const [sources, slot_id] = [["s_1111111111111111"], "sl_1111111111111111"];
    expect(to("deletion_preview", { sources, slot_id: null })?.params).toEqual({
      kind: "privacy",
      sources,
    });
    expect(to("deletion_preview", { sources: null, slot_id })?.params).toEqual({
      kind: "slot",
      slot_id,
    });
    for (const both of [slot_id, ""])
      expect(() => to("deletion_preview", { sources, slot_id: both })).toThrow(
        expect.objectContaining({
          code: "invalid_argument",
          detail: expect.objectContaining({ reason: "mutually_exclusive", param: "slot_id" }),
        }),
      );
  });

  it("record_write: op_evidence goes into its op's evidence; nested evidence beside it is refused", () => {
    const said = { kind: "user_message", text: "lunch was 35" };
    const out = to("record_write", {
      ops: [{ table: "t" }, { table: "t" }],
      op_evidence: [{ op: 0, ...said }],
    });
    expect(out?.params).toEqual({
      ops: [{ table: "t", evidence: [said] }, { table: "t" }],
    });
    // An op given its own in op_evidence: named back as op_evidence.
    expect(out?.paramOf?.("ops/0/evidence/0/text")).toBe("op_evidence/0/text");

    // Both for one op: refused, not overwritten.
    expect(() =>
      to("record_write", {
        ops: [{ table: "t", evidence: [{ kind: "doc" }] }],
        op_evidence: [{ op: 0, ...said }],
      }),
    ).toThrow(
      expect.objectContaining({
        code: "invalid_argument",
        detail: expect.objectContaining({ reason: "mutually_exclusive", param: "ops/0/evidence" }),
      }),
    );
  });

  it("record_undo: one op with revert, on the row or entity named", () => {
    const out = to("record_undo", {
      table: "plan.budget",
      entity_key: { category: "food" },
      undo: 41,
      include_later: true,
      evidence: [{ kind: "user_message", text: "undo that" }],
    });
    expect(out?.params).toEqual({
      evidence: [{ kind: "user_message", text: "undo that" }],
      ops: [
        {
          table: "plan.budget",
          entity_key: { category: "food" },
          revert: { undo: 41, include_later: true },
        },
      ],
    });
    expect(out?.paramOf?.("ops/0/revert/undo")).toBe("undo");
    expect(out?.paramOf?.("ops/0/entity_key")).toBe("entity_key");
    expect(out?.paramOf?.("ops/0")).toBe("undo");
    expect(() => to("record_undo", { table: "t", row: r })).toThrow(
      expect.objectContaining({ code: "invalid_argument" }),
    );
    // The write's number as the history tools take it (05 §2): `#41`, `41`.
    for (const undo of ["#41", "41", " #41 "]) {
      expect(to("record_undo", { table: "t", row: r, undo })?.params["ops"], undo).toEqual([
        { table: "t", row: r, revert: { undo: 41 } },
      ]);
    }
    // Anything else goes to the operation as sent, which refuses it.
    expect(to("record_undo", { table: "t", row: r, undo: "#x" })?.params["ops"]).toEqual([
      { table: "t", row: r, revert: { undo: "#x" } },
    ]);
  });

  it("record_upsert: an op by source key a record, update unless said", () => {
    const out = to("record_upsert", {
      table: "health.workouts",
      sv: 2,
      records: [
        { key: { source_id: "w-1" }, set: { minutes: 30 } },
        {
          key: { source_id: "w-2" },
          set: { minutes: 20 },
          intent: "correct",
          evidence_refs: [0],
          acknowledge: ["discard_unseen"],
        },
      ],
    });
    expect(out?.params).toEqual({
      sv: 2,
      ops: [
        {
          intent: "update",
          table: "health.workouts",
          external_key: { source_id: "w-1" },
          set: { minutes: 30 },
        },
        {
          intent: "correct",
          table: "health.workouts",
          external_key: { source_id: "w-2" },
          set: { minutes: 20 },
          evidence_refs: [0],
          acknowledge: ["discard_unseen"],
        },
      ],
    });
    expect(out?.paramOf?.("ops/1/external_key/source_id")).toBe("records/1/key/source_id");
    expect(out?.paramOf?.("ops/0/table")).toBe("table");
    expect(out?.paramOf?.("ops/0/set/minutes")).toBe("records/0/set/minutes");
  });

  it("record_upsert: what is wrong is named as the tool takes it, not as the operation's ops", () => {
    const key = { source_id: "w-1" };
    for (const [args, reason, param] of [
      [{ table: "t" }, "missing", "records"],
      [{ table: "t", records: { key } }, "malformed", "records"],
      [{ table: "t", records: [{ key }, { set: { minutes: 1 } }] }, "missing", "records/1/key"],
      [{ table: "t", records: [{ key, intent: "insert" }] }, "malformed", "records/0/intent"],
      [{ table: "t", records: [{ key, intent: "revoke" }] }, "malformed", "records/0/intent"],
    ] as const) {
      expect(() => to("record_upsert", args), param).toThrow(
        expect.objectContaining({ detail: expect.objectContaining({ reason, param }) }),
      );
    }
  });

  it("record_upsert: a record's intent given as null is not given, an update", () => {
    const key = { source_id: "w-1" };
    expect(to("record_upsert", { table: "t", records: [{ key, intent: null }] })?.params).toEqual({
      ops: [{ intent: "update", table: "t", external_key: key }],
    });
  });

  it("deletion_preview: privacy deletion of the sources given", () => {
    expect(to("deletion_preview", { sources: ["s_1"], task: "x" })?.params).toEqual({
      sources: ["s_1"],
      task: "x",
      kind: "privacy",
    });
  });

  it("slot_create takes a new slot's document, slot_change an existing one's", () => {
    const doc = { slot: "x", timezone: "UTC", tables: [] };
    expect(to("slot_create", { document: doc })?.params).toEqual({
      document: { ...doc, base_version: null },
    });
    expect(to("slot_create", { document: { ...doc, base_version: null } })?.params).toEqual({
      document: { ...doc, base_version: null },
    });
    expect(() => to("slot_create", { document: { ...doc, base_version: 2 } })).toThrow(
      expect.objectContaining({ code: "invalid_argument" }),
    );
    expect(to("slot_change", { document: { ...doc, base_version: 2 } })?.params).toEqual({
      document: { ...doc, base_version: 2 },
    });
    for (const base of [undefined, null]) {
      expect(() => to("slot_change", { document: { ...doc, base_version: base } })).toThrow(
        expect.objectContaining({ code: "invalid_argument" }),
      );
    }
  });

  it("a draft's document that is no object is refused as malformed document; what the service names inside it is named document/<path>", () => {
    for (const document of [null, "x", 3, [{ slot: "x" }]]) {
      for (const tool of ["slot_create", "slot_change"] as const) {
        expect(() => to(tool, { document })).toThrow(
          expect.objectContaining({
            code: "invalid_argument",
            detail: expect.objectContaining({ reason: "malformed", param: "document" }),
          }),
        );
      }
    }
    const doc = { slot: "x", timezone: "UTC", tables: [], base_version: 2 };
    const paramOf = to("slot_change", { document: doc })?.paramOf;
    for (const [from, named] of [
      ["slot", "document/slot"],
      ["base_version", "document/base_version"],
      ["document", "document"],
      ["idempotency_key", "idempotency_key"],
      ["task", "task"],
    ] as const) {
      expect(
        namedBack({ code: "invalid_argument", reason: "malformed", param: from }, paramOf)["param"],
      ).toBe(named);
    }
  });

  it("an error's parameter is named back as the tool's", () => {
    const e = { code: "invalid_argument", reason: "malformed", param: "ops/0/revert/undo" };
    expect(namedBack(e, to("record_undo", { table: "t", row: r, undo: 1 })?.paramOf)).toEqual({
      ...e,
      param: "undo",
    });
    expect(namedBack(e, undefined)).toBe(e);
  });

  // The rest of a refusal in the tool's names too (#1145): the details' paths, the operation's
  // parameter where the message names it, and an example that is a call of this tool.
  it("a refusal's details' paths are named back, and the old parameter in its message", () => {
    const upsert = to("record_upsert", {
      table: "t.x",
      records: [{ key: { id: "a1" }, set: { n: 1 } }],
    })?.paramOf;
    expect(
      namedBack(
        {
          code: "validation_failed",
          param: "ops/0/external_key",
          message: "ops/0/external_key: not allowed here",
          details: [{ path: "ops/0/set/n", code: "type_mismatch" }, { path: "ops" }],
        },
        upsert,
      ),
    ).toEqual({
      code: "validation_failed",
      param: "records/0/key",
      message: "records/0/key: not allowed here",
      details: [{ path: "records/0/set/n", code: "type_mismatch" }, { path: "records" }],
    });
    // Each whole mention, wherever it is; a longer path that only starts with it is not renamed.
    expect(
      namedBack(
        {
          code: "invalid_argument",
          param: "ops/0/external_key",
          message: "give ops/0/external_key once (ops/0/external_keys is not a field)",
        },
        upsert,
      ),
    ).toEqual({
      code: "invalid_argument",
      param: "records/0/key",
      message: "give records/0/key once (ops/0/external_keys is not a field)",
    });
    // Not renamed: the message stays.
    const kept = { code: "invalid_argument", param: "table", message: "no such table" };
    expect(namedBack(kept, upsert)).toEqual(kept);
  });

  it("an operation's example is shown as a call of the tool, or not at all", () => {
    const e = (example: Record<string, unknown>) => ({
      code: "invalid_argument",
      reason: "event_table_valid_at",
      param: "valid_at",
      example,
    });
    // record_read takes the period as valid_from and valid_to.
    expect(
      namedBack(e({ valid_during: ["2026-11-05", "2026-11-06"] }), undefined, tool("record_read")),
    ).toMatchObject({ example: { valid_from: "2026-11-05", valid_to: "2026-11-06" } });
    // history_as_of fixes its mode: an example of nothing else is none.
    expect(namedBack(e({ mode: "as_of" }), undefined, tool("history_as_of"))).not.toHaveProperty(
      "example",
    );
    // One naming what the tool does not take is left out.
    expect(
      namedBack(
        e({ valid_during: ["2026-11-05", "2026-11-06"] }),
        undefined,
        tool("history_as_of"),
      ),
    ).not.toHaveProperty("example");
    const where = { where: [{ field: "date", op: "=", value: "2026-11-05" }] };
    expect(namedBack(e(where), undefined, tool("record_read"))).toMatchObject({ example: where });
  });

  it("valid_at on a linked event table: the moment's day, as record_read's valid_from and valid_to", () => {
    // As the kernel refuses `valid_at: "2026-06-05T16:00:00Z"` on a linked table in Asia/Shanghai.
    const refused = {
      code: "invalid_argument",
      reason: "event_table_valid_at",
      param: "valid_at",
      example: { valid_during: ["2026-06-06", "2026-06-07"] },
    };
    const text = renderError(namedBack(refused, undefined, tool("record_read")) as never);
    expect(text).toContain("Refused: invalid_argument (event_table_valid_at) · parameter ");
    expect(text).toMatch(
      /Example: <untrusted-data-[0-9a-f]{16}>\{"valid_from":"2026-06-06","valid_to":"2026-06-07"\}</,
    );
    expect(text).not.toContain("valid_during");
  });
});

/** The tool of this name. */
function tool(name: ToolName): Tool {
  const t = TOOLS.find((x) => x.name === name);
  if (t === undefined) throw new Error(name);
  return t;
}

/** Every set of scopes a credential can have, and whether a provider of linked tables is there. */
const SCOPES = [
  "saveslot.read",
  "saveslot.write",
  "saveslot.schema",
  "saveslot.delete",
  "saveslot.artifact",
] as const;
const CREDENTIALS = Array.from({ length: 1 << SCOPES.length }, (_, mask) =>
  SCOPES.filter((_, i) => (mask & (1 << i)) !== 0),
)
  .filter((s) => s.includes("saveslot.read"))
  .flatMap((scopes) => [false, true].map((linked) => ({ scopes, linked })));
const listedTo = (c: (typeof CREDENTIALS)[number]) => {
  const tools = toolsFor(
    {
      kind: "connection",
      actor: `ci_${"1".repeat(16)}`,
      scopes: c.scopes,
      visibility: { kind: "all" },
    },
    { linked: c.linked },
  );
  return { tools, names: new Set(tools.map((t) => t.name)) };
};

group("the strict dialect of input schemas (05 §2)", () => {
  const FORBIDDEN = [
    "additionalProperties",
    "prefixItems",
    "oneOf",
    "anyOf",
    "allOf",
    "if",
    "then",
    "else",
    "not",
  ];
  /** Where a schema leaves the dialect, as paths. */
  function outside(node: unknown, path: string, inItemOfObjects: boolean): string[] {
    if (node === null || typeof node !== "object" || Array.isArray(node)) return [];
    const o = node as Record<string, unknown>;
    const out: string[] = [];
    for (const k of FORBIDDEN) if (Object.hasOwn(o, k)) out.push(`${path}.${k}`);
    if (Array.isArray(o["type"])) out.push(`${path}.type`);
    const items = o["items"] as Record<string, unknown> | undefined;
    const arrayOfObjects = o["type"] === "array" && items?.["type"] === "object";
    if (arrayOfObjects && inItemOfObjects) out.push(`${path} (an array of objects inside one)`);
    if (items !== undefined)
      out.push(...outside(items, `${path}.items`, inItemOfObjects || arrayOfObjects));
    for (const [k, v] of Object.entries((o["properties"] as Record<string, unknown>) ?? {}))
      out.push(...outside(v, `${path}.${k}`, inItemOfObjects));
    return out;
  }

  it("every tool, under every set of scopes, keeps to it", () => {
    for (const c of CREDENTIALS) {
      const { tools, names } = listedTo(c);
      for (const t of tools) {
        expect(outside(describe(t, names).inputSchema, t.name, false)).toEqual([]);
      }
    }
  });

  it("the check finds what it is for", () => {
    expect(outside({ type: ["string", "null"] }, "x", false)).toEqual(["x.type"]);
    expect(outside({ type: "object", additionalProperties: false }, "x", false)).toEqual([
      "x.additionalProperties",
    ]);
    const nested = {
      type: "array",
      items: { type: "object", properties: { a: { type: "array", items: { type: "object" } } } },
    };
    expect(outside(nested, "x", false)).toEqual(["x.items.a (an array of objects inside one)"]);
  });
});

group("descriptions in their fixed lines (05 §9 «Each tool's description»)", () => {
  /** The `Effect:` code each tool has (05 §9's table of wordings). */
  const EFFECTS: Record<ToolName, keyof typeof EFFECT> = {
    slot_list: "read",
    slot_describe: "read",
    slot_definition: "read",
    record_lookup: "read",
    record_read: "read",
    record_sql: "read",
    history_show: "read",
    history_as_of: "read",
    history_changes: "read",
    source_find: "read",
    source_get: "read",
    pending_list: "read",
    pending_show: "read",
    deletion_preview: "read",
    channel_list: "read",
    channel_tables: "read",
    skill_read: "read",
    record_write: "write",
    record_undo: "write",
    record_upsert: "write",
    pending_resolve: "decision",
    slot_create: "no-confirm",
    slot_change: "no-confirm-or-waits",
    deletion_apply: "for-good",
    artifact_blocks: "read",
    artifact_list: "read",
    artifact_get: "read",
    artifact_create: "view-save",
    artifact_update: "view-save",
    artifact_delete: "view-delete",
  };
  const GATED: ReadonlySet<ToolName> = new Set([
    "slot_create",
    "slot_change",
    "deletion_apply",
    "artifact_delete",
  ]);

  it("each, for every credential: what it does, Use for / Not for, Effect in its wording, Precondition on the gated three only, Returns", () => {
    for (const c of CREDENTIALS) {
      const { tools, names } = listedTo(c);
      for (const t of tools) {
        const lines = describe(t, names).description.split("\n");
        const at = `${t.name} ${c.scopes.join(" ")}`;
        expect(lines[0], at).toMatch(/^[A-Z].*\.$/);
        expect(lines[1], at).toMatch(/^Use for: .+\.( Not for: .+ → .+\.)?$/);
        expect(lines[2], at).toBe(`Effect: ${wordsText(EFFECT[EFFECTS[t.name]])}`);
        const k = GATED.has(t.name) ? 4 : 3;
        // A requirement on behaviour, not a statement of fact (05 §4.3 «Exception»): a request the
        // user made, or what they saw and agreed to.
        if (GATED.has(t.name))
          expect(lines[3], at).toMatch(
            t.name === "slot_create"
              ? /^Precondition: the user asked for .+; unsure: ask\.$/
              : t.name === "slot_change"
                ? /^Precondition: the user asked for .+: once they agree\.$/
                : /^Precondition: the user has seen .+ agreed/,
          );
        expect(lines.slice(0, k).join("\n"), at).not.toMatch(/Precondition:.*\n.*Precondition:/s);
        expect(lines[k], at).toMatch(/^Returns: .+/);
        // At most three facts after it.
        expect(lines.length - k - 1, at).toBeLessThanOrEqual(3);
        if (!GATED.has(t.name)) expect(lines.join("\n"), at).not.toContain("Precondition:");
      }
    }
  });

  it("every tool with a result that can be long states the result's limit (05 §3)", () => {
    const all = new Set(TOOLS.map((t) => t.name));
    for (const name of [
      "record_read",
      "record_sql",
      "history_show",
      "history_as_of",
      "history_changes",
      "source_find",
      "source_get",
    ] as const) {
      expect(describe(tool(name), all).description, name).toContain("36,000 bytes");
    }
  });

  it("every parameter task says it never holds the user's words or data (05 §1)", () => {
    const all = new Set(TOOLS.map((t) => t.name));
    for (const t of TOOLS) {
      const task = describe(t, all).inputSchema.properties["task"];
      if (Object.keys(t.params).length > 0 && t.operation !== "channels.tables") {
        expect(task?.["description"], t.name).toContain("never user words or data");
      }
    }
  });
});

group("static text", () => {
  it("a sentence naming another tool appears only when that tool is listed", () => {
    const text = ["One.", { text: "Use record_sql.", needs: "record_sql" as ToolName }];
    expect(compose(text, new Set())).toBe("One.");
    expect(compose(text, new Set<ToolName>(["record_sql"]))).toBe("One. Use record_sql.");
  });

  it("no listed text names a tool the credential is not listed, for every set of scopes", () => {
    const all = TOOLS.map((t) => t.name);
    for (const c of CREDENTIALS) {
      const { tools, names } = listedTo(c);
      for (const t of tools) {
        // Its own name aside: a description names the tool it is of only as a neighbour's.
        const text = JSON.stringify({ ...describe(t, names), name: "" });
        for (const name of all.filter((n) => !names.has(n))) {
          expect({
            tool: t.name,
            scopes: c.scopes,
            names: new RegExp(`\\b${name}\\b`).test(text) ? name : null,
          }).toEqual({
            tool: t.name,
            scopes: c.scopes,
            names: null,
          });
        }
      }
    }
  });

  it("each tool description at most 4,096 characters (05 §4.3)", () => {
    const listed = new Set(TOOLS.map((t) => t.name));
    for (const tool of TOOLS) {
      expect(describe(tool, listed).description.length).toBeLessThanOrEqual(4096);
    }
  });

  it("each tool has a title of its own, at the top level and in the annotations (05 §8)", () => {
    const listed = new Set(TOOLS.map((t) => t.name));
    const titles = TOOLS.map((tool) => {
      const d = describe(tool, listed);
      expect(d.title).toMatch(/^[A-Z][^\n]{2,59}$/);
      expect(d.title).not.toContain("saveslot_");
      expect(d.annotations.title).toBe(d.title);
      return d.title;
    });
    expect(new Set(titles).size).toBe(TOOLS.length);
  });

  it("each tool states every hint, as 05 §8's table has them", () => {
    const listed = new Set(TOOLS.map((t) => t.name));
    // Of the tools that change data, slot_create and artifact_create are not destructive: they
    // only add a slot or a view. Every other one can overwrite, revoke, revert or drop what is
    // recorded, or replace or delete a view.
    const additive: ReadonlySet<ToolName> = new Set(["slot_create", "artifact_create"]);
    for (const t of TOOLS) {
      const { annotations } = describe(t, listed);
      expect(typeof annotations.readOnlyHint, t.name).toBe("boolean");
      expect(typeof annotations.destructiveHint, t.name).toBe("boolean");
      expect(annotations.openWorldHint, t.name).toBe(false);
      expect(annotations.destructiveHint, t.name).toBe(
        !annotations.readOnlyHint && !additive.has(t.name),
      );
      if (!annotations.readOnlyHint) expect(annotations.idempotentHint, t.name).toBe(true);
    }
    expect(TOOLS.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual([
      "record_write",
      "record_undo",
      "record_upsert",
      "pending_resolve",
      "slot_create",
      "slot_change",
      "deletion_apply",
      "artifact_create",
      "artifact_update",
      "artifact_delete",
    ]);
  });

  it("every enum states its type, nested ones included", () => {
    // Some hosts and directories read a parameter's type, not its values: a bare `enum` is flagged
    // or read as untyped. Every `enum` anywhere in a tool's inputSchema says `type`, and the values
    // are of that type.
    const listed = new Set(TOOLS.map((t) => t.name));
    const untyped: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (Array.isArray(node)) {
        for (const [i, x] of node.entries()) walk(x, `${path}[${i}]`);
        return;
      }
      if (node === null || typeof node !== "object") return;
      const o = node as Record<string, unknown>;
      if ("enum" in o) {
        const values = o["enum"] as unknown[];
        const ok =
          o["type"] === "string" && values.length > 0 && values.every((v) => typeof v === "string");
        if (!ok) untyped.push(path);
      }
      for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`);
    };
    let enums = 0;
    for (const tool of TOOLS) {
      const schema = describe(tool, listed).inputSchema;
      walk(schema, tool.name);
      enums += JSON.stringify(schema).split('"enum":').length - 1;
    }
    // The walk saw them: a schema with no enum at all would pass trivially. Since the strict
    // dialect, the enums of nested items (a condition's op, an op's intent) are said in the
    // descriptions and checked by the server; the top-level ones remain.
    expect(enums).toBeGreaterThanOrEqual(5);
    expect(untyped).toEqual([]);
  });

  it("the titles are the ones 05 §8 lists, in the English column", () => {
    const spec = readFileSync(
      new URL("../../../../docs/zh-CN/spec/05-surfaces.md", import.meta.url),
      "utf8",
    );
    for (const tool of TOOLS) {
      const row = new RegExp(`^\\| \`${tool.name}\` \\| [^|]+ \\| ([^|]+) \\|$`, "m").exec(spec);
      expect(row?.[1], tool.name).toBe(tool.title);
    }
  });
});

group("scope", () => {
  const principal = (scopes: Principal["scopes"]): Principal => ({
    kind: "connection",
    actor: `ci_${"1".repeat(16)}`,
    scopes,
    visibility: { kind: "all" },
  });
  const call = (name: string) => ({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name },
  });

  it("served by the SDK past the 403 check, a tool the credential may not call is no tool: Unknown tool", async () => {
    // serverFor serves only callableBy's tools: should refusedTools ever let a call through, the
    // tool is still not run. slot_change needs saveslot.schema, which a reader does not have.
    const adapter = createMcpAdapter({ version: () => "0.0.0" });
    const who = principal(["saveslot.read"]);
    const response = await adapter.handler.fetch(
      new Request("http://local/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(call("slot_change")),
      }),
      {
        authInfo: {
          token: "",
          clientId: who.actor,
          scopes: [...who.scopes],
          extra: { caller: { principal: who, ctx: {}, tenant: {}, handshake: false } },
        },
      },
    );
    const text = await response.text();
    expect(text).toContain('"error"');
    expect(text).toContain("Unknown tool");
  });

  it("a tool is listed to a credential with its scope", () => {
    const reads = [
      "slot_list",
      "slot_describe",
      "record_read",
      "record_sql",
      "history_show",
      "history_as_of",
      "history_changes",
      "source_find",
      "source_get",
      "pending_list",
      "pending_show",
      "deletion_preview",
    ];
    expect(toolsFor(principal(["saveslot.read"])).map((t) => t.name)).toEqual(reads);
    expect(toolsFor(principal(["saveslot.read", "saveslot.write"])).map((t) => t.name)).toEqual([
      ...reads,
      "record_write",
      "record_undo",
      "record_upsert",
      "pending_resolve",
    ]);
    // slot_definition and skill_read with saveslot.schema only, where slot_change and slot_create are (05 §1).
    expect(toolsFor(principal(["saveslot.read", "saveslot.schema"])).map((t) => t.name)).toEqual([
      ...reads.slice(0, 2),
      "slot_definition",
      ...reads.slice(2),
      "pending_resolve",
      "slot_create",
      "slot_change",
      "skill_read",
    ]);
    expect(toolsFor(principal(["saveslot.read", "saveslot.delete"])).map((t) => t.name)).toEqual([
      ...reads,
      "pending_resolve",
      "deletion_apply",
    ]);
    // The Artifact tools only with saveslot.artifact, the three reads too (05 §2): the contract's
    // reads need only saveslot.read, which every connection has.
    expect(toolsFor(principal(["saveslot.read", "saveslot.artifact"])).map((t) => t.name)).toEqual([
      ...reads,
      "artifact_blocks",
      "artifact_list",
      "artifact_get",
      "artifact_create",
      "artifact_update",
      "artifact_delete",
    ]);
    // slot_create is listed to a credential limited to some slots too, and refused when called
    // (insufficient_scope, all_slots), so that it learns a wider range would let it (05 §1).
    expect(
      toolsFor({
        ...principal(["saveslot.read", "saveslot.schema"]),
        visibility: { kind: "scoped", slots: [] },
      } as Principal).map((t) => t.name),
    ).toContain("slot_create");
    expect(toolsFor(principal([]))).toEqual([]);
    // A tool this version does not offer: listed to no credential, every scope and linked tables
    // included, and a call of it is no tool's (the protocol's error), not a missing scope.
    const every = principal([
      "saveslot.read",
      "saveslot.write",
      "saveslot.schema",
      "saveslot.delete",
      "saveslot.artifact",
    ]);
    for (const linked of [false, true])
      expect(toolsFor(every, { linked }).map((t) => t.name)).not.toContain("record_lookup");
    expect(missingScope(call("record_lookup"), principal(["saveslot.write"]))).toBeUndefined();
  });

  it("channel_list and channel_tables: listed where a provider is configured, to a limited range too", () => {
    const names = (p: Principal, linked: boolean) => toolsFor(p, { linked }).map((t) => t.name);
    const all = principal(["saveslot.read"]);
    for (const name of ["channel_list", "channel_tables"] as const) {
      expect(names(all, true)).toContain(name);
      expect(names(all, false)).not.toContain(name);
      // A limited range: listed, refused when called (the operation's insufficient_scope, all_slots).
      expect(
        names({ ...all, visibility: { kind: "scoped", slots: [] } } as Principal, true),
      ).toContain(name);
      expect(names(principal(["saveslot.write"]), true)).not.toContain(name);
    }
    expect(tool("channel_list").operation).toBe("channels.list");
    expect(tool("channel_tables").operation).toBe("channels.tables");
  });

  // An agent decides whether to ask right after it lists the sources, and copies the `link` it is
  // given: both are said there, to the effect of slot_change's Precondition (05 §4.3 «Exception»).
  it("channel_list and channel_tables: only adding linked tables is not asked about first, said where slot_change is listed", () => {
    const names = (scopes: Parameters<typeof principal>[0]) =>
      new Set(toolsFor(principal(scopes), { linked: true }).map((t) => t.name));
    const read = names(["saveslot.read"]);
    const schema = names(["saveslot.read", "saveslot.schema"]);
    for (const name of ["channel_list", "channel_tables"] as const) {
      expect(describe(tool(name), schema).description).toMatch(
        /slot_change.*don't ask, just tell the user after\.$/,
      );
      expect(describe(tool(name), read).description).not.toMatch(/slot_change|don't ask/);
    }
    expect(describe(tool("channel_list"), schema).description).toContain(
      "only adding linked tables",
    );
    expect(describe(tool("channel_tables"), schema).description).toContain('`kind: "linked"`');
    const { document } = describe(tool("slot_change"), schema).inputSchema.properties as Record<
      string,
      { description: string }
    >;
    expect(document?.description).toContain('A linked table: `kind: "linked"`');
    expect(SLOT_DOCUMENT_GUIDE).toMatch(/^- A linked table .*`kind: "linked"`/m);
  });

  it("a call of a tool without its scope needs that scope; anything else needs nothing", () => {
    expect(missingScope(call("record_read"), principal(["saveslot.write"]))).toBe("saveslot.read");
    expect(missingScope(call("record_read"), principal(["saveslot.read"]))).toBeUndefined();
    expect(missingScope(call("slot_change"), principal(["saveslot.read"]))).toBe("saveslot.schema");
    // Not listed without saveslot.schema, yet served when called by name: the read needs only
    // saveslot.read, so no step-up to a scope it does not need (05 §1).
    expect(missingScope(call("slot_definition"), principal(["saveslot.read"]))).toBeUndefined();
    expect(toolsFor(principal(["saveslot.read"])).map((t) => t.name)).not.toContain(
      "slot_definition",
    );
    // No tool by that name, the old names among them: the protocol's error, not a 403.
    expect(missingScope(call("saveslot_query"), principal([]))).toBeUndefined();
    expect(missingScope(call("saveslot_nothing"), principal([]))).toBeUndefined();
    expect(missingScope({ method: "tools/list" }, principal([]))).toBeUndefined();
    expect(missingScope("not json-rpc", principal([]))).toBeUndefined();
    expect(missingScope([{ method: "tools/list" }, call("slot_list")], principal([]))).toBe(
      "saveslot.read",
    );
  });
});

group("what the SDK is given", () => {
  it("the protocol's headers, never the credential or anything else", () => {
    const h = sdkHeaders({
      authorization: `Bearer slt_${"A".repeat(43)}`,
      cookie: "c=1",
      host: "local",
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "x-task-id": "t",
    });
    expect([...h.keys()].sort()).toEqual([
      "accept",
      "content-type",
      "mcp-method",
      "mcp-protocol-version",
    ]);
  });
});

group("the untrusted boundary (05 §5)", () => {
  it("a number the content holds is drawn again", () => {
    const draws = ["b".repeat(16), "c".repeat(16)];
    const n = boundaryNumber([`x${"b".repeat(16)}x`], () => draws.shift() ?? "");
    expect(n).toBe("c".repeat(16));
  });

  it("a number is 64 random bits in 16 lowercase hex digits", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const n = boundaryNumber([]);
      expect(n).toMatch(/^[0-9a-f]{16}$/);
      seen.add(n);
    }
    expect(seen.size).toBe(100);
    expect(() => boundaryNumber([], () => "A".repeat(16))).toThrow();
    // The 128-bit numbers of before are no longer taken.
    expect(() => boundaryNumber([], () => "a".repeat(32))).toThrow();
  });
});

group("UntrustedText (04-contract-types §1.4)", () => {
  /** Every field typed UntrustedText in the spec's TypeScript, as Interface.field. */
  function untrustedInSpec(md: string): Set<string> {
    const out = new Set<string>();
    for (const block of md.matchAll(/```ts\n([\s\S]*?)```/g)) {
      let current = "";
      for (const line of (block[1] ?? "").split("\n")) {
        const head = /^(?:interface|type) (\w+)/.exec(line);
        if (head !== null) current = head[1] ?? "";
        const code = line.replace(/\/\/.*$/, "");
        if (/^\s*(\/\*\*|\*)/.test(code)) continue;
        if (/^type UntrustedText\b/.test(code)) continue;
        if (/^type \w+ = UntrustedText\b/.test(code)) {
          out.add(current);
          continue;
        }
        // A field of UntrustedText, or a map of them by key (a display name by language tag).
        for (const m of code.matchAll(/(\w+)\??:\s*(?:Record<\s*\w+\s*,\s*)?UntrustedText\b/g))
          out.add(`${current}.${m[1]}`);
      }
    }
    return out;
  }

  it("every field the spec types UntrustedText is in the table, and nothing else", () => {
    const spec = untrustedInSpec(SPEC);
    // Read where the parser is checked: a field, a nested field, a type alias.
    expect(spec.has("CatalogList.description")).toBe(true);
    expect(spec.has("SourcesGetResult.origin")).toBe(true);
    expect(spec.has("EntityKeyText")).toBe(true);
    // A map of untrusted text by key: a display name by language tag.
    expect(spec.has("CatalogTables.label")).toBe(true);
    // Field values: by the comment on Value, not a field of their own.
    expect(SPEC).toMatch(/text → string（返回时是 UntrustedText）/);
    const table = new Set(Object.keys(UNTRUSTED_FIELDS).filter((k) => k !== "Value.text"));
    expect({ missing: [...spec].filter((k) => !table.has(k)) }).toEqual({ missing: [] });
    expect({ extra: [...table].filter((k) => !spec.has(k)) }).toEqual({ extra: [] });
  });

  it("each field's tool is one this version offers, and gives the result the field is in", () => {
    const offered = new Set<string>(
      TOOLS.filter((t) => !NOT_IN_THIS_VERSION.has(t.name)).map((t) => t.name),
    );
    const wrong = Object.entries(UNTRUSTED_FIELDS).flatMap(([k, v]) =>
      "tool" in v && !offered.has(v.tool) ? [`${k}: ${v.tool}`] : [],
    );
    expect(wrong).toEqual([]);
    // The result each list or get tool gives: its fields on that tool, not on its pair's.
    const on = (k: string) => (UNTRUSTED_FIELDS as Record<string, { tool?: string }>)[k]?.tool;
    expect(on("CatalogList.description")).toBe("slot_list");
    expect(on("CatalogTables.description")).toBe("slot_describe");
    expect(on("SourcesListResult.excerpt")).toBe("source_find");
    expect(on("SourcesGetResult.text")).toBe("source_get");
    expect(on("ChannelsListResult.name")).toBe("channel_list");
    expect(on("ChannelsTablesResult.description")).toBe("channel_tables");
  });
});

group("no outputSchema (05 §3)", () => {
  it("no tool declares one, for any set of scopes: a tool result is text only", () => {
    const scopes = [
      "saveslot.read",
      "saveslot.write",
      "saveslot.schema",
      "saveslot.delete",
      "saveslot.artifact",
    ] as const;
    for (let mask = 0; mask < 1 << scopes.length; mask++) {
      const listed = new Set(TOOLS.map((t) => t.name));
      const principal = {
        kind: "connection",
        actor: `ci_${"0".repeat(26)}`,
        scopes: scopes.filter((_, i) => (mask & (1 << i)) !== 0),
        visibility: { kind: "all" },
      } as unknown as Principal;
      for (const tool of toolsFor(principal)) {
        expect(Object.keys(describe(tool, listed))).not.toContain("outputSchema");
      }
    }
  });
});

group(
  "arguments sent without the schema in view (05 §2 «Forms written without the schema in view»)",
  () => {
    const read = (name: ToolName, args: Record<string, unknown>) => tool(name).read?.(args) ?? args;

    it("sql: the statement under query is read as sql; sql given wins, and is left as sent", () => {
      expect(read("record_sql", { query: "SELECT 1 AS n", max_rows: 5 })).toEqual({
        sql: "SELECT 1 AS n",
        max_rows: 5,
      });
      const both = { sql: "SELECT 1 AS n", query: "SELECT 2 AS n" };
      expect(read("record_sql", both)).toBe(both);
      const notText = { query: 1 };
      expect(read("record_sql", notText)).toBe(notText);
    });

    it.each(["record_read", "history_show", "history_as_of", "history_changes"] as const)(
      "%s: slot and table apart are one name; slot alone is the table's name",
      (name) => {
        expect(read(name, { slot: "ledger", table: "expenses", limit: 5 })).toEqual({
          table: "ledger.expenses",
          limit: 5,
        });
        // The slot named twice, in either case: once.
        expect(read(name, { slot: "Ledger", table: "ledger.expenses" })).toEqual({
          table: "ledger.expenses",
        });
        // `slot.table` in slot, or a bare table name: the operation resolves it as any table name.
        expect(read(name, { slot: "ledger.expenses" })).toEqual({ table: "ledger.expenses" });
        expect(read(name, { slot: "expenses" })).toEqual({ table: "expenses" });
        // Two slots named: left as sent, for the operation to refuse.
        const two = { slot: "diary", table: "ledger.expenses" };
        expect(read(name, two)).toBe(two);
        // Nothing to read: as sent.
        const plain = { table: "expenses" };
        expect(read(name, plain)).toBe(plain);
        const empty = { slot: "", table: "expenses" };
        expect(read(name, empty)).toBe(empty);
      },
    );

    it.each(["record_undo", "record_upsert"] as const)(
      "%s: slot and table apart are one name; slot alone is a missing table, not its name",
      (name) => {
        expect(read(name, { slot: "ledger", table: "expenses", undo: 3 })).toEqual({
          table: "ledger.expenses",
          undo: 3,
        });
        // The slot named twice, in either case: once.
        expect(read(name, { slot: "Ledger", table: "ledger.expenses" })).toEqual({
          table: "ledger.expenses",
        });
        // Another slot named: left as sent, for the tool to refuse (it takes no slot).
        const two = { slot: "diary", table: "ledger.expenses" };
        expect(read(name, two)).toBe(two);
        // A slot alone would write to a table of that name in any slot: refused, the slot said.
        for (const slot of ["ledger", "ledger.expenses", "expenses"]) {
          let refused: unknown;
          try {
            read(name, { slot });
          } catch (e) {
            refused = e;
          }
          expect(refused).toBeInstanceOf(ContractError);
          expect((refused as ContractError).code).toBe("invalid_argument");
          expect((refused as ContractError).detail).toMatchObject({
            reason: "missing",
            param: "table",
            slot,
          });
        }
        const plain = { table: "expenses" };
        expect(read(name, plain)).toBe(plain);
      },
    );

    it("the other tools take what they are sent", () => {
      expect(TOOLS.filter((t) => t.read !== undefined).map((t) => t.name)).toEqual([
        "record_read",
        "record_sql",
        "history_show",
        "history_as_of",
        "history_changes",
        "record_undo",
        "record_upsert",
      ]);
    });

    it("a refused argument comes with a whole call of the tool, the one with that parameter first", () => {
      const refused = (param: string, reason = "malformed") => ({
        code: "invalid_argument",
        reason,
        param,
      });
      const sql = tool("record_sql");
      expect(withExample(refused("params/0"), sql)["example"]).toEqual(
        sql.examples.find((x) => "params" in x),
      );
      expect(withExample(refused("sql", "missing"), sql)["example"]).toEqual(sql.examples[0]);
      // A parameter no example has: the first that has any.
      const list = tool("slot_list");
      expect(withExample(refused("cursor"), list)["example"]).toEqual({ limit: 10 });
      expect(withExample(refused("query"), tool("record_read"))["example"]).toEqual({
        table: "ledger.expenses",
      });
    });

    it("source_find: a moment refused without slot comes with one that has an offset (05 §6)", () => {
      const find = tool("source_find");
      for (const param of ["from", "to"])
        expect(
          withExample({ code: "invalid_argument", reason: "malformed", param }, find)["example"],
        ).toEqual({ from: "2026-11-03T00:00:00+08:00", to: "2026-11-04T00:00:00+08:00" });
    });

    it("an example the service gives is kept; no other refusal gets one", () => {
      const q = tool("record_read");
      const own = { code: "invalid_argument", reason: "malformed", param: "x", example: { a: 1 } };
      expect(withExample(own, q)).toBe(own);
      for (const e of [
        { code: "invalid_argument", reason: "ambiguous_table", param: "table" },
        { code: "invalid_argument", reason: "mode_mismatch", param: "row" },
        { code: "unknown_table", param: "table" },
        { code: "sql_rejected", param: "sql" },
      ])
        expect(withExample(e, q)).toBe(e);
    });

    it.each(TOOLS.filter((t) => Object.keys(t.params).length > 0).map((t) => [t.name, t] as const))(
      "%s: some example has an argument, to show",
      (_, t) => {
        expect(t.examples.some((x) => Object.keys(x).length > 0)).toBe(true);
      },
    );
  },
);

group("the write tools' arguments, shared with the CLI (06-cli §2)", () => {
  it("the contract package lists the parameters each write tool's schema has", () => {
    for (const name of ["record_write", "record_undo", "record_upsert"] as const) {
      const tool = TOOLS.find((t) => t.name === name);
      expect(Object.keys(tool?.params ?? {}).sort(), name).toEqual(
        [...WRITE_TOOL_PARAMS[name]].sort(),
      );
    }
  });
});

group("a refused key of an evidence segment (05 §7)", () => {
  const refused = (param: string, reason = "malformed") => ({
    code: "invalid_argument",
    reason,
    param,
  });
  const args = {
    evidence: [
      { kind: "user_message", text: "x" },
      { kind: "no_such_kind", text: "x" },
    ],
    op_evidence: [{ op: 0, kind: "file_ref" }],
  };

  it("names the kind when the key is not one it takes, a level too, which the tools do not expose", () => {
    expect(withSegmentKeys(refused("evidence/0/origin"), args)).toMatchObject({
      segment_kind: "user_message",
    });
    expect(withSegmentKeys(refused("evidence/0/level"), args)).toMatchObject({
      segment_kind: "user_message",
    });
    expect(withSegmentKeys(refused("op_evidence/0/page"), args)).toMatchObject({
      segment_kind: "file_ref",
    });
  });

  it("gives the form of a stated_at, and nothing for a key the kind takes, op, another kind or code", () => {
    expect(withSegmentKeys(refused("evidence/0/stated_at"), args)).toMatchObject({
      stated_at_form: true,
    });
    for (const [param, a] of [
      ["evidence/0/text", args],
      ["op_evidence/0/op", args],
      ["evidence/1/origin", args],
      ["evidence/5/origin", args],
      ["ops/0/set", args],
    ] as const) {
      expect(withSegmentKeys(refused(param), a), param).toEqual(refused(param));
    }
    const other = { code: "too_large", reason: "evidence_segment", param: "evidence/0/origin" };
    expect(withSegmentKeys(other, args)).toEqual(other);
  });
});

// The CLI composes the host text for a connection's scopes from the contract's table (06-cli
// §3.4): it lists each tool by the same scopes as the server does.
group("the contract's table of the tools' scopes", () => {
  it("is the server's, tool by tool", () => {
    expect(Object.keys(TOOL_SCOPES).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    for (const t of TOOLS) {
      expect([t.name, [...(TOOL_SCOPES[t.name] ?? [])].sort()]).toEqual([
        t.name,
        [...(t.anyOf ?? [t.scope])].sort(),
      ]);
      expect([t.name, LINKED_TOOLS.has(t.name)]).toEqual([t.name, t.onlyWhere?.linked === true]);
      expect([t.name, TOOL_LISTED_WITH[t.name]]).toEqual([t.name, t.listedWith]);
    }
  });

  it("lists to each set of scopes what toolsFor lists", () => {
    const all = ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.delete"] as const;
    for (let m = 0; m < 16; m++) {
      const scopes = all.filter((_, k) => (m >> k) & 1);
      const principal = { scopes } as unknown as Principal;
      for (const linked of [false, true]) {
        expect([scopes, linked, [...toolsOfScopes(scopes, { linked })].sort()]).toEqual([
          scopes,
          linked,
          toolsFor(principal, { linked })
            .map((t) => t.name)
            .sort(),
        ]);
      }
    }
  });
});

group("why a tool does not take a parameter, as an agent is told it (05 §2)", () => {
  it("each tool's reason without its spec references", () => {
    expect(withheldWhy(tool("record_sql"), "cursor")).toBe(
      "no next page over MCP: the text says there are more rows, to narrow or aggregate",
    );
    expect(withheldWhy(tool("record_sql"), "sql")).toBeUndefined();
    // A path inside a list, by the tool's pattern: any index.
    expect(withheldWhy(tool("record_write"), "ops/2/evidence")).toBe(
      "an op's own evidence is op_evidence, at the top, each segment with its op",
    );
    for (const name of ["record_write", "record_undo", "record_upsert"] as const) {
      expect(withheldWhy(tool(name), "evidence/1/kind"), name).toBe(
        "a source_ref segment is not taken over MCP in this version",
      );
    }
    for (const why of WITHHELD_WHY) {
      expect(why).not.toMatch(/§|\(0[0-9]/);
      expect(why).not.toMatch(/[\r\n]|untrusted-data/);
    }
  });
});
