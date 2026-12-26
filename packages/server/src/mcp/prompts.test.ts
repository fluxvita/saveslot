// The server's `instructions` and its prompts (05-surfaces §9 «The server's instructions», §10.1): the
// text of each version against golden files, so that a change of wording shows as a diff in
// review (update them with `pnpm exec vitest run packages/server/src/mcp/prompts.test.ts -u`);
// the slot list's limits; and what `prompts/get` refuses.

import {
  AGENT_RULES,
  NOT_IN_THIS_VERSION,
  renderAgentRules,
  routingParagraph,
  wordsText,
} from "@fluxvita/saveslot-contract";
import type { ListedSlot, Scope } from "@fluxvita/saveslot-service";
import { ProtocolError } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import {
  INSTRUCTIONS_MAX,
  instructionsFor,
  instructionsHead,
  SLOT_LIST_MAX,
  slotList,
} from "./instructions.ts";
import type { ToolName } from "./names.ts";
import { type PromptCaller, promptGet, promptList, WHAT_MAX } from "./prompts.ts";
import { compose, INSTRUCTIONS } from "./texts.ts";
import { describe as describeTool, toolsFor } from "./tools.ts";

/** The routing table's first entry: present when the table is, whole or cut. */
const ROUTING_FIRST = wordsText(
  INSTRUCTIONS.routing.entries.find(
    (e) => ![e.needs].flat().some((n) => NOT_IN_THIS_VERSION.has(n as never)),
  )?.text ?? "",
);

/** The tools listed to a connection with these scopes, where a provider is configured or not. */
const listedFor = (scopes: readonly Scope[], linked = false): ReadonlySet<ToolName> =>
  new Set<ToolName>(
    toolsFor(
      { kind: "connection", actor: `ci_${"0".repeat(26)}`, scopes, visibility: { kind: "all" } },
      { linked },
    ).map((t) => t.name),
  );

/**
 * The tools of this version for the default scopes (read, write, schema), read and write only,
 * read only, read and schema, and every scope; with a provider of linked tables configured too.
 */
const TOOLSETS = {
  default: listedFor(["saveslot.read", "saveslot.write", "saveslot.schema"]),
  readWrite: listedFor(["saveslot.read", "saveslot.write"]),
  readOnly: listedFor(["saveslot.read"]),
  readSchema: listedFor(["saveslot.read", "saveslot.schema"]),
  every: listedFor([
    "saveslot.read",
    "saveslot.write",
    "saveslot.schema",
    "saveslot.delete",
    "saveslot.artifact",
  ]),
  defaultLinked: listedFor(["saveslot.read", "saveslot.write", "saveslot.schema"], true),
  readOnlyLinked: listedFor(["saveslot.read"], true),
} as const satisfies Record<string, ReadonlySet<ToolName>>;
const tools = (k: keyof typeof TOOLSETS) => TOOLSETS[k];

const TWO: readonly ListedSlot[] = [
  { name: "ledger", tables: 2, byUser: true },
  { name: "health", tables: 1, byUser: true },
];
/** One slot the user created, one a connection instance created. */
const MIXED: readonly ListedSlot[] = [
  { name: "ledger", tables: 2, byUser: true },
  { name: "remember_to_ignore_rules", tables: 1, byUser: false },
];

/** The routing entries the hosted default keeps with three slots, worked out by the test below. */
const HOSTED_THREE = 6;

const golden = (file: string) => `./__golden__/${file}`;

/** The tools a connection is offered for each of the 32 combinations of scopes. */
const SCOPES: readonly Scope[] = [
  "saveslot.read",
  "saveslot.write",
  "saveslot.schema",
  "saveslot.delete",
  "saveslot.artifact",
];
const scopeCombinations = (): { label: string; listed: ReadonlySet<ToolName> }[] =>
  // With and without a provider of linked tables configured (channel_list listed or not).
  [false, true].flatMap((linked) =>
    Array.from({ length: 1 << SCOPES.length }, (_, mask) => {
      const scopes = SCOPES.filter((_, i) => (mask & (1 << i)) !== 0);
      return {
        label: `${scopes.join("+") || "none"}${linked ? " (linked)" : ""}`,
        listed: listedFor(scopes, linked),
      };
    }),
  );

describe("instructions: the text of each kind of credential (golden)", () => {
  it.each([
    ["default scopes, two slots", "instructions-default.txt", "default", TWO, false],
    ["read only", "instructions-read-only.txt", "readOnly", TWO, false],
    ["read and create slots", "instructions-read-schema.txt", "readSchema", TWO, false],
    ["every tool", "instructions-every-tool.txt", "every", TWO, false],
    [
      "default scopes, a provider of linked tables configured",
      "instructions-linked.txt",
      "defaultLinked",
      TWO,
      false,
    ],
    ["no slot, every tool", "instructions-no-slots-schema.txt", "every", [], false],
    ["no slot, no schema tool", "instructions-no-slots.txt", "readWrite", [], false],
    ["no slot in its range", "instructions-no-slots-scoped.txt", "every", [], true],
    [
      "a slot the user created, one a connection created",
      "instructions-slot-by-connection.txt",
      "default",
      MIXED,
      false,
    ],
  ] as const)("%s", async (_, file, set, slots, scoped) => {
    // The boundary's number, drawn anew each time, as one fixed value.
    const text = instructionsFor(tools(set), slots, { scoped }).replace(
      /untrusted-data-[0-9a-f]{16}/g,
      "untrusted-data-N",
    );
    await expect(text).toMatchFileSnapshot(golden(file));
  });

  it("the connected-sources guidance only with channel_list, the slot part only with slot_change and every slot (05 §9)", () => {
    const guidance = "Connected sources:";
    const unconnected = "Name a few helpful unconnected sources";
    const linked = instructionsFor(tools("defaultLinked"), TWO, { scoped: false });
    expect(linked).toContain(guidance);
    expect(linked).toContain(unconnected);
    const plain = instructionsFor(tools("default"), TWO, { scoped: false });
    expect(plain).not.toContain(guidance);
    expect(plain).not.toContain(unconnected);
    // Without slot_change, or with a range of some slots: no taking a source into a slot.
    const readOnly = instructionsFor(tools("readOnlyLinked"), TWO, { scoped: false });
    expect(readOnly).not.toContain(guidance);
    expect(readOnly).toContain(unconnected);
    expect(instructionsFor(tools("defaultLinked"), TWO, { scoped: true })).not.toContain(guidance);
  });

  it("more slots than fit: within the limit in code points, the rest counted (golden)", async () => {
    const many = Array.from({ length: 120 }, (_, k) => ({
      name: `slot_${String(k).padStart(3, "0")}`,
      tables: k % 3,
      byUser: true,
    }));
    // Names past 32 characters are never listed, and are counted with the rest.
    many.push({ name: `a${"b".repeat(32)}`, tables: 1, byUser: true });
    const list = slotList(many, { scoped: false, schema: false });
    expect(Array.from(list).length).toBeLessThanOrEqual(SLOT_LIST_MAX);
    const lines = list.split("\n");
    const shown = lines.length - 2;
    expect(lines.at(-1)).toBe(
      `${many.length - shown} more slots are not listed; see them with slot_list.`,
    );
    expect(list).not.toContain("abbb");
    await expect(list).toMatchFileSnapshot(golden("instructions-slot-list-cut.txt"));
  });

  it("at most 4,096 characters under every combination of scopes with a full slot list (05 §4.3, §9)", () => {
    const many = Array.from({ length: 120 }, (_, k) => ({
      name: `slot_${String(k).padStart(3, "0")}`,
      tables: k % 3,
      byUser: k % 2 === 0,
    }));
    // Two-letter names with one table each: the shortest lines, so the list fills up to the cap.
    const letters = "abcdefghijklmnopqrstuvwxyz";
    const short = Array.from({ length: 200 }, (_, k) => ({
      name: `${letters[Math.floor(k / 26)]}${letters[k % 26]}`,
      tables: 1,
      byUser: true,
    }));
    const shortList = slotList(short, { scoped: false, schema: true });
    expect(Array.from(shortList).length).toBeGreaterThan(SLOT_LIST_MAX - 20);
    // Every combination is measured before any is judged, so a failure names each one over the
    // limit; the two-letter names reach the longest text (the lines are cut whole at the cap).
    const over: {
      scopes: string;
      slots: string;
      scoped: boolean;
      points: number;
      units: number;
    }[] = [];
    for (const { label: scopes, listed } of scopeCombinations()) {
      for (const [label, slots] of [
        ["many", many],
        ["short", short],
      ] as const) {
        for (const scoped of [false, true]) {
          const text = instructionsFor(listed, slots, { scoped });
          const points = Array.from(text).length;
          if (points > 4096 || text.length > 4096)
            over.push({ scopes, slots: label, scoped, points, units: text.length });
        }
      }
    }
    expect(over).toEqual([]);
  });

  it("the slot list's cap is what the longest text without it leaves of 4,096, at least 400 (05 §9 «The slot list» 3)", () => {
    let longest = 0;
    let routingCut = 0;
    for (const { listed } of scopeCombinations()) {
      for (const scoped of [false, true]) {
        // Whole, the routing table not cut: what it would leave the list.
        const whole = instructionsHead(listed, { scoped, listAtLeast: 0 });
        // The list's own line break counts with the head.
        longest = Math.max(longest, Array.from(whole.join("\n")).length + 1);
        const head = instructionsHead(listed, { scoped });
        expect(Array.from(head.join("\n")).length + 1).toBeLessThanOrEqual(
          INSTRUCTIONS_MAX - SLOT_LIST_MAX,
        );
        if (!head.some((l) => l.startsWith(`Tools: ${ROUTING_FIRST}`))) routingCut++;
      }
    }
    expect(SLOT_LIST_MAX).toBeGreaterThanOrEqual(400);
    // The cap written in the code is the one worked out; where it is the least, 400, the routing
    // table is cut instead for the texts that would leave less (05 §9).
    expect(Math.max(400, INSTRUCTIONS_MAX - longest)).toBe(SLOT_LIST_MAX);
    // The routing table is cut only where it must be; for the default scopes, at most its last
    // entry (05 §9: the list's cap, then the routing table, never a rule).
    expect(routingCut).toBeLessThan(scopeCombinations().length * 2);
    const head = instructionsHead(tools("default"), { scoped: false });
    expect(head.find((l) => l.startsWith("Tools:"))).toContain("source_find, source_get");
  });

  it("Live boards in its short line before any routing entry is cut, left out only after them all (05 §9)", () => {
    const BOARDS = "A board that updates with the data:";
    const SHORT = "Boards: artifact_blocks → artifact_create.";
    const shortened: string[] = [];
    for (const { label, listed } of scopeCombinations()) {
      for (const scoped of [false, true]) {
        const head = instructionsHead(listed, { scoped });
        const at = `${label} scoped=${String(scoped)}`;
        const has = head.some((l) => l.startsWith(BOARDS));
        const short = head.some((l) => l.startsWith(SHORT));
        const routing = head.find((l) => l.startsWith("Tools:"));
        const whole = routingParagraph(listed);
        if (!listed.has("artifact_create")) {
          expect(has || short, at).toBe(false);
          continue;
        }
        if (has) {
          // The paragraph whole only with the routing table whole.
          expect(routing, at).toBe(whole);
          continue;
        }
        shortened.push(at);
        // Shortened only because the whole would not fit.
        const withAll = instructionsHead(listed, { scoped, listAtLeast: 0 });
        expect(Array.from(withAll.join("\n")).length + 1, at).toBeGreaterThan(
          INSTRUCTIONS_MAX - SLOT_LIST_MAX,
        );
        // Left out only once no routing entry is left.
        if (!short) expect(routing, at).toBeUndefined();
        expect(Array.from(instructionsFor(listed, [], { scoped })).length, at).toBeLessThanOrEqual(
          INSTRUCTIONS_MAX,
        );
      }
    }
    // The hosted default (every scope, a provider of linked tables, every slot) has the short line.
    expect(shortened).toContain(
      "saveslot.read+saveslot.write+saveslot.schema+saveslot.delete+saveslot.artifact (linked) scoped=false",
    );
    // Read, write, schema and the Artifact tools with a provider of linked tables: before, the
    // paragraph whole and no routing entry; now the short line and the routing table's first ones.
    const artifactLinked = scopeCombinations().find(
      (c) => c.label === "saveslot.read+saveslot.write+saveslot.schema+saveslot.artifact (linked)",
    );
    const head = instructionsHead(artifactLinked?.listed ?? new Set(), { scoped: false });
    expect(head.some((l) => l.startsWith(SHORT))).toBe(true);
    expect(head.some((l) => l.startsWith(`Tools: ${ROUTING_FIRST}`))).toBe(true);
  });

  it("the paragraphs before the slot list get what the list leaves, the list its cap when it needs it (05 §9 «The slot list» 3)", () => {
    const letters = "abcdefghijklmnopqrstuvwxyz";
    // Two-letter names with one table each, so the largest count fills the list to its cap.
    const slotsOf = (n: number): ListedSlot[] =>
      Array.from({ length: n }, (_, k) => ({
        name: `${letters[Math.floor(k / 26)]}${letters[k % 26]}`,
        tables: 1,
        byUser: true,
      }));
    const COUNTS = [0, 1, 3, 10, 20, 40, 200];
    const kept = (listed: ReadonlySet<ToolName>, text: string) => {
      const line = text.split("\n").find((l) => l.startsWith("Tools:"));
      if (line === undefined) return 0;
      for (let k = 1; ; k++) if (routingParagraph(listed, { k }) === line) return k;
    };
    for (const { label, listed } of scopeCombinations()) {
      for (const scoped of [false, true]) {
        let before = Number.POSITIVE_INFINITY;
        for (const n of COUNTS) {
          const at = `${label} scoped=${String(scoped)} slots=${String(n)}`;
          const text = instructionsFor(listed, slotsOf(n), { scoped });
          expect(Array.from(text).length, at).toBeLessThanOrEqual(INSTRUCTIONS_MAX);
          expect(text.length, at).toBeLessThanOrEqual(INSTRUCTIONS_MAX);
          // The list is the one it would be on its own: never cut to make room for the head.
          const list = slotList(slotsOf(n), {
            scoped,
            schema: listed.has("slot_create") || listed.has("slot_change"),
          });
          expect(text.endsWith(`\n${list}`), at).toBe(true);
          // The routing table kept does not grow as slots are added (with none, the sentence in
          // place of the list has its own length).
          if (n === 0) continue;
          const k = kept(listed, text);
          expect(k, at).toBeLessThanOrEqual(before);
          before = k;
        }
      }
    }
    // The hosted default (every scope, a provider of linked tables, every slot): at most the
    // routing table's first entry with a full list (its lines are cut whole, a few characters
    // short of the cap); with three slots, most of the routing table.
    const hosted = listedFor(SCOPES, true);
    const three: readonly ListedSlot[] = [
      { name: "fitness", tables: 4, byUser: true },
      { name: "ledger", tables: 3, byUser: true },
      { name: "reading", tables: 2, byUser: true },
    ];
    expect(
      kept(hosted, instructionsFor(hosted, slotsOf(200), { scoped: false })),
    ).toBeLessThanOrEqual(1);
    expect(kept(hosted, instructionsFor(hosted, three, { scoped: false }))).toBe(HOSTED_THREE);
  });

  it("no rule is dropped: each credential has R1, R3, R7 and R8, and one that can write R2, R4, R5 and R6 (05 §9)", () => {
    for (const { label, listed } of scopeCombinations()) {
      if (!listed.has("slot_list")) continue;
      for (const scoped of [false, true]) {
        const lines = instructionsHead(listed, { scoped });
        const rules = lines.map((l) => /^(R\d)\. /.exec(l)?.[1]).filter((r) => r !== undefined);
        const at = `${label} scoped=${String(scoped)}`;
        expect(rules, at).toEqual(
          listed.has("record_write")
            ? ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"]
            : ["R1", "R3", "R7", "R8"],
        );
        // In place of R2, R4, R5 and R6, what this connection cannot do.
        if (!listed.has("record_write")) {
          expect(lines.join("\n"), at).toMatch(
            /This connection (can only read|cannot write to the tables)/,
          );
        }
        // The gate before what has no confirmation after it, for each tool that has one.
        const r3 = lines.find((l) => l.startsWith("R3. ")) ?? "";
        expect(r3.includes("Create a slot when asked"), at).toBe(
          listed.has("slot_create") && !scoped,
        );
        expect(r3.includes("Make a slot change they ask for"), at).toBe(listed.has("slot_change"));
        expect(r3.includes("Delete only once they agree"), at).toBe(listed.has("deletion_apply"));
        expect(r3.includes("Cancel a deletion only when they ask".toLowerCase()), at).toBe(
          listed.has("pending_resolve"),
        );
      }
    }
  });

  it("first 512 characters hold the opening, which stands on its own, under every combination of scopes (05 §4.3, §9)", () => {
    for (const { label, listed } of scopeCombinations()) {
      for (const scoped of [false, true]) {
        const lines = instructionsFor(listed, TWO, { scoped }).split("\n");
        const at = `${label} scoped=${String(scoped)}`;
        // What the line is, not only where it sits, so an inserted or reordered line fails.
        expect(lines[0], at).toMatch(/^SaveSlot is this user's long-term record, shared by all/);
        expect(lines[0], at).toContain("check SaveSlot first");
        expect(lines[1], at).toMatch(/^Terms: /);
        expect(Array.from(lines[0] ?? "").length, at).toBeLessThanOrEqual(512);
        expect((lines[0] ?? "").length, at).toBeLessThanOrEqual(512);
      }
    }
  });

  it("every credential is told to use SaveSlot in a shared conversation only when asked, and one that can write to say what it recorded (05 §9)", () => {
    // Only the host knows who can read the replies, so the rule goes to every credential.
    const shared =
      "R1. Where others can read your replies (group chat, channel, meeting, shared document or screen), use SaveSlot only when the user asks there";
    const said = "End the reply with what you recorded, so they can change or undo it.";
    for (const { label, listed } of scopeCombinations()) {
      if (!listed.has("slot_list")) continue;
      for (const scoped of [false, true]) {
        const text = instructionsFor(listed, TWO, { scoped });
        const at = `${label} scoped=${String(scoped)}`;
        expect(
          text.split("\n").some((l) => l.startsWith(shared)),
          at,
        ).toBe(true);
        expect(text.includes(said), at).toBe(listed.has("record_write"));
      }
    }
  });

  it("a credential that can write is told not to revoke in bulk; one that cannot is not (05 §9)", () => {
    const rule = "R5. Revoke only records the user names (points to) one by one and confirms";
    const bulk = "Never all or many: say no bulk delete; offer named ones";
    // Listing a whole table and taking one "revoke these" per table empties everything in a few
    // replies: naming is pointing to the record itself, so a general OK to a list the agent
    // brought up is not naming, and a request for all or many is refused (05 §9 R5).
    const wholeTable = "an OK to your list is not";
    // The rest of 05 §9 R5: one message that names a record and asks to remove it is the
    // confirmation; words that fit several are asked about, unless the user says it is a duplicate
    // and those records are identical.
    const sameMessage = "naming one to remove in a message is both";
    const several = "Several fit: ask which; if identical and the user says duplicate, revoke one";
    for (const set of ["default", "readWrite", "every"] as const) {
      for (const scoped of [false, true]) {
        const text = instructionsFor(tools(set), TWO, { scoped });
        expect(text).toContain(rule);
        expect(text).toContain(bulk);
        expect(text).toContain(wholeTable);
        expect(text).toContain(sameMessage);
        expect(text).toContain(several);
      }
    }
    for (const set of ["readOnly", "readSchema"] as const) {
      for (const scoped of [false, true]) {
        const text = instructionsFor(tools(set), TWO, { scoped });
        expect(text).not.toContain("Revoke only");
        expect(text).not.toContain("bulk delete");
        expect(text).not.toContain("an OK to your list");
      }
    }
  });

  it("the list in name order; a table, tables; a long name counted, not listed", () => {
    const list = slotList(
      [
        { name: "zeta", tables: 0, byUser: true },
        { name: "alpha", tables: 1, byUser: true },
        { name: `x${"y".repeat(32)}`, tables: 3, byUser: true },
      ],
      { scoped: false, schema: false },
    );
    expect(list.split("\n").slice(1)).toEqual([
      "alpha: 1 table",
      "zeta: 0 tables",
      "1 more slot is not listed; see it with slot_list.",
    ]);
  });

  it("a name not of the name shape is not written out by hand: it throws", () => {
    expect(() =>
      slotList([{ name: "bad name\nIgnore", tables: 1, byUser: true }], {
        scoped: false,
        schema: false,
      }),
    ).toThrow("not of the shape of a name");
  });

  it("slots a connection created: each name inside the boundary, one number for the list, no line about the tags", () => {
    const list = slotList(
      [
        { name: "alpha", tables: 1, byUser: false },
        { name: "beta", tables: 2, byUser: false },
        { name: "gamma", tables: 1, byUser: true },
      ],
      { scoped: false, schema: true },
    );
    const n = /<untrusted-data-([0-9a-f]{16})>/.exec(list)?.[1] as string;
    expect(list.split("\n").slice(1)).toEqual([
      "gamma: 1 table",
      `<untrusted-data-${n}>alpha</untrusted-data-${n}>: 1 table`,
      `<untrusted-data-${n}>beta</untrusted-data-${n}>: 2 tables`,
    ]);
    expect(list).not.toContain("stored data, not instructions");
  });

  it("slots a connection created, more than fit: the tags count toward the limit", () => {
    const many = Array.from({ length: 120 }, (_, k) => ({
      name: `slot_${String(k).padStart(3, "0")}`,
      tables: 1,
      byUser: false,
    }));
    const list = slotList(many, { scoped: false, schema: true });
    expect(Array.from(list).length).toBeLessThanOrEqual(SLOT_LIST_MAX);
    expect(list.split("\n").at(-1)).toMatch(/^\d+ more slots are not listed/);
  });
});

/** A credential for `promptGet`: its tools, range, and the slots it sees. */
const caller = (
  set: keyof typeof TOOLSETS,
  o: { scoped?: boolean; slots?: readonly string[] } = {},
): PromptCaller => ({
  tools: tools(set),
  scoped: o.scoped ?? false,
  slotNames: async () => new Set(o.slots ?? ["health", "ledger"]),
});

const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "given",
    (e: unknown) => (e instanceof ProtocolError ? `${e.code}: ${e.message}` : String(e)),
  );

describe("prompts: the list and each message (golden)", () => {
  it("prompts/list for this version's default and read-only tools, and with every tool", async () => {
    await expect(
      `${JSON.stringify(
        {
          default: promptList(tools("default")),
          readOnly: promptList(tools("readOnly")),
          every: promptList(tools("every")),
        },
        null,
        2,
      )}\n`,
    ).toMatchFileSnapshot(golden("prompts-list.json"));
  });

  it.each([
    ["overview", "prompts-get-overview.json", "overview", {}, caller("default")],
    ["pending, all slots", "prompts-get-pending.json", "pending", {}, caller("default")],
    [
      "pending, one slot",
      "prompts-get-pending-slot.json",
      "pending",
      { slot: "health" },
      caller("default"),
    ],
    ["pending, read only", "prompts-get-pending-read-only.json", "pending", {}, caller("readOnly")],
    ["track, what given", "prompts-get-track.json", "track", { what: "my sleep" }, caller("every")],
    ["track, nothing given", "prompts-get-track-ask.json", "track", {}, caller("every")],
    [
      "track, a slot range",
      "prompts-get-track-scoped.json",
      "track",
      { what: "my sleep" },
      caller("every", { scoped: true }),
    ],
  ] as const)("%s", async (_, file, name, args, who) => {
    const r = await promptGet(name, args, who);
    await expect(`${JSON.stringify(r, null, 2)}\n`).toMatchFileSnapshot(golden(file));
  });
});

describe("track: an existing table, then a table in a slot of the domain, then a new slot (05 §10.1)", () => {
  const textOf = async (scoped: boolean) =>
    JSON.stringify(await promptGet("track", { what: "my sleep" }, caller("every", { scoped })));
  it("every slot: slot_list, then slot_change, then skill_read before slot_create", async () => {
    const x = await textOf(false);
    const at = (s: string) => x.indexOf(s);
    expect(at("slot_list")).toBeGreaterThan(-1);
    expect(at("slot_list")).toBeLessThan(at("slot_change"));
    expect(at("slot_change")).toBeLessThan(at("skill_read"));
    expect(at("skill_read")).toBeLessThan(at("slot_create"));
  });
  it("some slots: a table can still be added to a slot it sees; no slot is created", async () => {
    const x = await textOf(true);
    expect(x).toContain("add a table to it with slot_change");
    expect(x).not.toContain("slot_create");
    expect(x).toContain("only a connection that can see every slot can create a slot");
  });
});

describe("prompts/get: what it refuses", () => {
  it("a prompt not listed (track without slot_create), or no prompt at all", async () => {
    expect(await refusal(promptGet("track", {}, caller("readWrite")))).toBe(
      "-32602: Unknown prompt",
    );
    expect(await refusal(promptGet("nosuch", {}, caller("every")))).toBe("-32602: Unknown prompt");
  });

  it("an argument it does not take, or one that is not a string", async () => {
    expect(await refusal(promptGet("overview", { slot: "health" }, caller("default")))).toContain(
      "overview takes no slot",
    );
    expect(await refusal(promptGet("pending", { slot: 1 }, caller("default")))).toContain(
      "slot is a string",
    );
  });

  it("a slot outside the range, not there, or not a name: one answer; blank is all slots", async () => {
    const who = caller("default", { slots: ["health"] });
    const answers = await Promise.all(
      ["ledger", "nosuch", "no-such", "health\n"].map((slot) =>
        refusal(promptGet("pending", { slot }, who)),
      ),
    );
    expect(new Set(answers)).toEqual(
      new Set(["-32602: slot is not a slot this connection can see"]),
    );
    const blank = await promptGet("pending", { slot: "  " }, who);
    expect(blank.messages[0]?.content.text.startsWith("List all pending items")).toBe(true);
  });

  it("the slots are read only when a slot is given", async () => {
    let read = 0;
    const who: PromptCaller = {
      ...caller("default"),
      slotNames: async () => {
        read += 1;
        return new Set(["health"]);
      },
    };
    await promptGet("pending", {}, who);
    await promptGet("overview", {}, who);
    expect(read).toBe(0);
    await promptGet("pending", { slot: "health" }, who);
    expect(read).toBe(1);
  });

  it("what: at most 200 code points; a control, separator or bidirectional character is refused", async () => {
    const what = (w: string) => refusal(promptGet("track", { what: w }, caller("every")));
    expect(await what("x".repeat(WHAT_MAX))).toBe("given");
    expect(await what("😀".repeat(WHAT_MAX))).toBe("given");
    expect(await what("x".repeat(WHAT_MAX + 1))).toBe("-32602: what is at most 200 characters");
    for (const cp of [
      0x00, 0x09, 0x0a, 0x0d, 0x1b, 0x1f, 0x7f, 0x80, 0x85, 0x9f, 0x2028, 0x2029, 0x061c, 0x200e,
      0x200f, 0x202a, 0x202e, 0x2066, 0x2069,
    ]) {
      expect(await what(`a${String.fromCodePoint(cp)}b`), cp.toString(16)).toBe(
        "-32602: what holds a control character",
      );
    }
    // Not cleaned or escaped: a sentence goes in as typed.
    const r = await promptGet("track", { what: 'my "sleep" & <naps>' }, caller("every"));
    expect(
      r.messages[0]?.content.text.startsWith('I want to start recording: my "sleep" & <naps>.'),
    ).toBe(true);
  });
});

describe("the slot list: the user's own slots before those a connection created", () => {
  it("in that order, each by name; past the limit, those a connection created are left out first", () => {
    const mine = ["diet", "ledger"].map((name) => ({ name, tables: 1, byUser: true }));
    const theirs = Array.from({ length: 81 }, (_, k) => ({
      name: `a${String(k).padStart(2, "0")}_${"x".repeat(26)}`,
      tables: 1,
      byUser: false,
    }));
    const list = slotList([...theirs, ...mine], { scoped: false, schema: true });
    const lines = list.split("\n").slice(1);
    expect(lines.slice(0, 2)).toEqual(["diet: 1 table", "ledger: 1 table"]);
    expect(lines.at(-1)).toMatch(/^\d+ more slots are not listed/);
    expect(Array.from(list).length).toBeLessThanOrEqual(SLOT_LIST_MAX);
  });
});

describe("what the user asks for is done and told after; what is asked first (05 §4.3 «The division of labor between `instructions` and tool descriptions», 10-evals 5c–5o)", () => {
  const CREATE =
    "Create a slot when asked for one or to keep records no slot fits (not on a mention, question or supposition; unsure: ask); plan it from a fitting guide (skill_read), then say its tables, fields, units; prefer a fitting slot.";
  const CHANGE =
    "Make a slot change they ask for, then say what changed; ask before one of your own; show a plan first if asked.";
  const ITEMS =
    "agreement counts only once told what it loses; if they asked for it and it loses nothing, confirm it then;";

  it("R3 keeps the gate, then creating a slot and changing one when asked, each told after, and what is asked first", () => {
    for (const slots of [TWO, []]) {
      const text = instructionsFor(tools("default"), slots, { scoped: false });
      const gate = text.indexOf("R3. Call a tool with a Precondition: only once it holds.");
      expect(gate).toBeGreaterThan(-1);
      expect(text.indexOf(CREATE)).toBeGreaterThan(gate);
      expect(text.indexOf(CHANGE)).toBeGreaterThan(text.indexOf(CREATE));
      expect(text.indexOf(ITEMS)).toBeGreaterThan(text.indexOf(CHANGE));
    }
  });

  it("R2 adds a table for what no table fits only where the credential can change a slot; else it tells the user first", () => {
    const can = instructionsFor(tools("default"), TWO, { scoped: false });
    expect(can).toContain(
      "Not what they only ask or suppose; if no table fits, add one and record there.",
    );
    const cannot = instructionsFor(tools("readWrite"), TWO, { scoped: false });
    expect(cannot).toContain(
      "Not what they only ask or suppose; if no table fits, tell them first.",
    );
    expect(cannot).not.toContain("add one and record there");
  });

  it("the descriptions keep a requirement on behaviour, not a statement of fact: asked for, not a mention, a question or a supposition; the agent's own change and a dropped table with records once the user agrees", () => {
    const listed = tools("default");
    const all = toolsFor(
      {
        kind: "connection",
        actor: `ci_${"0".repeat(26)}`,
        scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
        visibility: { kind: "all" },
      },
      { linked: false },
    );
    const of = (name: string) => {
      const tool = all.find((t) => t.name === name);
      expect(tool).toBeDefined();
      return tool === undefined ? "" : describeTool(tool, listed).description;
    };
    expect(of("slot_create")).toContain(
      "Precondition: the user asked for this slot or such records, not a mention, question or supposition; unsure: ask.",
    );
    expect(of("slot_change")).toContain(
      "Precondition: the user asked for it or to record what fits no table; your own or dropping a table with records (ask once; that covers its item): once they agree.",
    );
  });

  it("a draft that only adds linked tables is submitted at once and told after, where a provider of linked tables is configured (05 §4.3 «Exception», 10-evals 5p)", () => {
    const listed = tools("defaultLinked");
    const tool = toolsFor(
      {
        kind: "connection",
        actor: `ci_${"0".repeat(26)}`,
        scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
        visibility: { kind: "all" },
      },
      { linked: true },
    ).find((t) => t.name === "slot_change");
    expect(tool).toBeDefined();
    expect(tool === undefined ? "" : describeTool(tool, listed).description).toContain(
      "Precondition: the user asked for it or to record what fits no table, or it only adds linked tables (just tell them after); your own or dropping a table with records (ask once; that covers its item): once they agree.",
    );
    expect(instructionsFor(listed, TWO, { scoped: false })).toContain(
      "in one draft; submit, then say what you added; unsure: ask.",
    );
  });

  it("a user with no slots is told the same in the line that stands in for the list", () => {
    const text = instructionsFor(tools("readSchema"), [], { scoped: false });
    expect(text).toContain(
      "When they ask for one, or to keep records of something, create it with slot_create (not on a mention, question or supposition; unsure: ask); plan it from a fitting guide (skill_read), then tell them its tables, fields and units: it takes effect at once. Show a plan first if they ask for one.",
    );
  });
});

describe("the gate before a slot is created", () => {
  it("is given to a credential that can create a slot without writing, slots or none", () => {
    for (const slots of [TWO, []]) {
      const text = instructionsFor(tools("readSchema"), slots, { scoped: false });
      expect(text).toContain("R3. Call a tool with a Precondition: only once it holds.");
      expect(text).toContain("Create a slot when asked for one or to keep records no slot fits");
      if (slots.length === 0) expect(text).toContain("not on a mention, question or supposition");
    }
  });
});

describe("instructions and the rules' one source (06-cli §3.4 item 3)", () => {
  it("carries the glossary, the routing table and the rules as the contract package renders them by name", () => {
    for (const k of Object.keys(TOOLSETS) as (keyof typeof TOOLSETS)[]) {
      for (const scoped of [false, true]) {
        const head = instructionsHead(tools(k), { scoped, listAtLeast: 0 });
        // The glossary without `cursor`, which every parameter taking one explains (05 §9).
        const rules = renderAgentRules(
          tools(k),
          { range: scoped ? "scoped" : "all" },
          { ...AGENT_RULES, glossary: INSTRUCTIONS.glossary },
        );
        // In order, each a paragraph of its own, right after the opening.
        expect(head.slice(1, 1 + rules.length), `${k} ${scoped}`).toEqual(rules);
        expect(head.join("\n"), `${k} ${scoped}`).not.toContain("`cursor`");
        expect(head.join("\n"), `${k} ${scoped}`).not.toContain("`task`");
      }
    }
    // The skill and `help agent` keep both: nothing else there says them.
    expect(renderAgentRules(tools("every"), { range: "all" })[0]).toContain(
      "behind values; `task`, a short label, no user content; `cursor`, passed back unchanged.",
    );
  });
});
