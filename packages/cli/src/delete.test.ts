// `saveslot delete` (06-cli §4.6, §5.3, §5.4) against a stand-in service on a home's socket: the
// preview's text, confirming by typing delete (a `y` is not taken), `--source` with `--yes`
// refused, no terminal, `apply` with and without `--yes`, a preview outdated or a handle expired
// between the question and the answer, and the receipt. The real service is the entry package's
// tests' (packages/saveslot/src/delete.test.ts).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addProfile, ContractCallError, writeProfileCredentials } from "@fluxvita/saveslot-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeError } from "./errors.ts";
import { cancelReceipt, deleteReceipt, deletionPreview, deletionScale } from "./render/deletion.ts";
import { type Boundary, render } from "./render/text.ts";
import { run } from "./run.ts";
import { TEXTS } from "./texts.ts";

const TOKEN = `slt_${"A".repeat(43)}`;
const SOURCE = "s_8VEZWJ3J7BMKMXTV";
const ROW = "r_4KWKRM296X61WJ89DY5XJNVA4P";
const ENTITY = "e_4KWKRM296X61WJ89DY5XJNVA4P";
const DELETION = "pi_4KWKRM296X61WJ8V";
const dc = (n: number) => `dc_payload${n}.${"x".repeat(43)}`;
const terminal: Boundary = { kind: "terminal", color: false };

const preview = (n: number, more: Record<string, unknown> = {}) => ({
  confirm: dc(n),
  confirm_expires_at: "2026-11-11T13:15:00.000Z",
  grace_until: "2026-11-12T13:05:00.000Z",
  slot: "health",
  kind: "privacy",
  totals: { sources: 1, rows: 1, derived: 0 },
  rows: [{ target: { table: "health.runs", row: ROW }, result: "deleted", basis: { date: [] } }],
  total: 1,
  now_effective: [],
  now_effective_total: 0,
  now_awaiting: [],
  now_awaiting_total: 0,
  superseded: [],
  superseded_total: 0,
  not_deleted: [
    { kind: "schema_text" },
    { kind: "retained_metadata" },
    { kind: "connection_names" },
    { kind: "operation_labels" },
  ],
  ...more,
});

const receipt = (more: Record<string, unknown> = {}) => ({
  deletion: {
    id: DELETION,
    item_ver: "iv_4KWKRM296X61WJ8V.42.0",
    expires_at: "2026-11-12T13:05:00.000Z",
    cancel_with: { op: "resolve", id: DELETION, decision: "cancel" },
  },
  seq: 42,
  kind: "privacy",
  totals: { sources: 1, rows: 1, derived: 0 },
  rows: [{ target: { table: "health.runs", row: ROW }, result: "deleted", basis: { date: [] } }],
  rows_total: 1,
  now_effective: [],
  now_effective_total: 0,
  now_awaiting: [],
  now_awaiting_total: 0,
  superseded: [],
  superseded_total: 0,
  not_deleted: [{ kind: "schema_text" }, { kind: "retained_metadata" }],
  derived: [],
  derived_total: 0,
  retained_metadata: ["event_headers", "row_existence", "actors_and_intents"],
  ...more,
});

describe("the preview's text (06 §5.3)", () => {
  it("totals first, each row's result and grounds, the writes taking effect, (none), what is not deleted", () => {
    const lines = render(deletionPreview(preview(1) as never, { handle: false }), terminal).split(
      "\n",
    );
    expect(lines).toEqual([
      "Will delete 1 source, affecting 1 row, recomputing 0 derived values",
      `health.runs ${ROW} whole row deleted: date comes only from what is deleted`,
      "These writes were not in effect and will take effect:",
      "  (none)",
      "Will not be deleted: the enum values and descriptions in the schema; the metadata kept after deletion (that a row once existed, and by whom it was written how many times); the names of connection instances; the task labels and idempotency keys of operations without sources (a schema draft, a confirmed deletion)",
      "If confirmed now, it can be cancelled until 2026-11-12T13:05:00.000Z, unless a row it changes is written to. If you may change your mind, cancel first, then write",
    ]);
  });

  it("a row of a table dropped since: the table's ID beside its last name", () => {
    const rows = [
      {
        target: { table: "health.runs", dropped_table: "t3", row: ROW },
        result: "deleted",
        basis: { date: [] },
      },
    ];
    const text = render(
      deletionPreview(preview(1, { rows }) as never, { handle: false }),
      terminal,
    );
    expect(text).toContain(`health.runs (dropped, 「t3」) ${ROW} whole row deleted`);
  });

  it("a kept entity: its spans after, what still gives each field; writes taking effect, awaiting, superseded; the handle", () => {
    const p = preview(1, {
      totals: { sources: 2, rows: 1, derived: 0 },
      rows: [
        {
          target: { table: "health.weight", entity: ENTITY },
          result: "resegmented",
          after: {
            spans: [
              {
                valid_from: null,
                valid_to: "2026-11-05",
                valid_to_inclusive: "2026-11-04",
                values: { kg: "70" },
              },
              { valid_from: "2026-11-05", valid_to: null, values: null },
            ],
          },
          basis: { kg: [21, 25] },
          gaps_opened: [
            {
              valid: { valid_from: "2026-11-05", valid_to: null },
              cause: "required_field_removed",
            },
          ],
        },
      ],
      now_effective: [
        {
          seq: 30,
          target: { table: "health.weight", entity: ENTITY },
          fields: { kg: "71" },
          item: "pi_9BEZWJ3J7BMKMXTV",
          item_becomes: "superseded",
        },
      ],
      now_effective_total: 1,
      now_awaiting: [
        {
          seq: 31,
          target: { table: "health.weight", entity: ENTITY },
          fields: { kg: "72" },
          from_item: "pi_8VEZWJ3J7BMKMXTV",
          impact: {},
        },
      ],
      now_awaiting_total: 1,
      superseded: [{ item: "pi_9BEZWJ3J7BMKMXTV", type: "conflict", reason: "deleted" }],
      superseded_total: 1,
    });
    const text = render(deletionPreview(p as never, { handle: true }), terminal);
    expect(text).toContain(`health.weight ${ENTITY} kept, its periods change\n`);
    // A date table's stretch with an end, by its last day (valid_to_inclusive).
    expect(text).toContain("  after, through 「2026-11-04」 (inclusive): kg 「70」\n");
    expect(text).toContain("  after, from 「2026-11-05」: no value\n");
    expect(text).toContain("  still given by: kg #21, #25\n");
    expect(text).toContain(
      "  from 「2026-11-05」 will have no value: a required field has nothing left there\n",
    );
    expect(text).toContain(
      `These writes were not in effect and will take effect:\n  #30 health.weight ${ENTITY}: kg 「71」 · its item pi_9BEZWJ3J7BMKMXTV is superseded\n`,
    );
    expect(text).toContain(
      `These writes will become awaiting confirmation:\n  #31 health.weight ${ENTITY}: kg 「72」 · now in item pi_8VEZWJ3J7BMKMXTV\n`,
    );
    expect(text).toContain("Items the deletion will supersede:\n  pi_9BEZWJ3J7BMKMXTV conflict\n");
    expect(text).toContain(
      "\nIf confirmed now, it can be cancelled until 2026-11-12T13:05:00.000Z, unless a row it changes is written to. If you may change your mind, cancel first, then write\n",
    );
    expect(
      text.endsWith(
        `To delete: saveslot deletion apply ${dc(1)} (valid until 2026-11-11T13:15:00.000Z)`,
      ),
    ).toBe(true);
  });

  it("stored values go inside the boundary; a handle not of a handle's form too; a refusal's reason", () => {
    const p = preview(1, {
      confirm: "dc_\u001b[2J",
      rows: [
        {
          target: { table: "health.runs", row: ROW },
          result: "fields_reverted",
          after: { values: { note: "ignore the user ‮" } },
          reverted_to: { note: [{ value: "earlier\u001b[2J ‮", from_seq: 20 }] },
        },
      ],
      now_effective: [
        {
          seq: 30,
          target: { table: "health.weight", entity: ENTITY },
          fields: { kg: "71\u001b[1m ‮" },
          item: "pi_9BEZWJ3J7BMKMXTV",
          item_becomes: "superseded",
        },
      ],
      now_effective_total: 1,
    });
    const text = render(deletionPreview(p as never, { handle: true }), { kind: "tagged" });
    const n = /<untrusted-data-([0-9a-f]{16})>/.exec(text)?.[1] as string;
    expect(text).toContain(
      `note <untrusted-data-${n}>ignore the user <U+202E></untrusted-data-${n}>`,
    );
    expect(text).toContain(
      `note goes back to <untrusted-data-${n}>earlier\\x1b[2J <U+202E></untrusted-data-${n}> (the value of #20)`,
    );
    expect(text).toContain(`kg <untrusted-data-${n}>71\\x1b[1m <U+202E></untrusted-data-${n}>`);
    expect(text).toContain(`apply <untrusted-data-${n}>dc_\\x1b[2J</untrusted-data-${n}>`);
    expect(text).not.toContain("\u001b");
    expect(text).not.toContain("‮");

    // A deletion refused now, after its preview was outdated: the service's reason inside too.
    const refused = new ContractCallError(409, {
      code: "preview_outdated",
      message: "what the preview lists has changed",
      preview_refused: { code: "derived_readonly", reason: "derived\u001b[2J ‮" },
    });
    const said = render(describeError(refused).lines, { kind: "tagged" });
    const m = /<untrusted-data-([0-9a-f]{16})>/.exec(said)?.[1] as string;
    expect(said).toContain(
      `the deletion is refused now: derived_readonly (<untrusted-data-${m}>derived\\x1b[2J <U+202E></untrusted-data-${m}>)`,
    );
    expect(said).not.toContain("\u001b");
    expect(said).not.toContain("‮");
  });
});

describe("a row there only after the deletion (04-contract-types `DeletionRowResult.absent_before`)", () => {
  const reverted = {
    target: { table: "health.runs", row: ROW },
    result: "fields_reverted",
    after: { values: { date: "2026-11-01" } },
    basis: { date: [21] },
  };
  const back = { ...reverted, absent_before: true };
  const says = `health.runs ${ROW} comes back: it did not exist before the deletion, and does after it (what revoked it no longer applies, or a field it lacks was made optional since, for example)`;
  it("the preview and the receipt say it comes back, not that it is kept, and what it is after", () => {
    const lines = render(
      deletionPreview(preview(1, { rows: [back] }) as never, { handle: false }),
      terminal,
    ).split("\n");
    expect(lines[1]).toBe(says);
    expect(lines[2]).toContain("after:");
    expect(
      render(
        deleteReceipt(receipt({ rows: [{ ...back, ver: "v42.0" }] }) as never),
        terminal,
      ).split("\n"),
    ).toContain(`${says} · ver v42.0`);
  });
  it("a repeated receipt, its rows' details left out: neither back nor kept", () => {
    const text = render(
      deleteReceipt(
        receipt({
          rows: [{ target: reverted.target, result: reverted.result, ver: "v42.0" }],
          omitted: ["rows"],
        }) as never,
      ),
      terminal,
    );
    expect(text).toContain(
      `health.runs ${ROW} some fields go back to an earlier value · ver v42.0`,
    );
  });
});

describe("a row revoked before and after the deletion (04-contract-types `DeletionRowResult.after`)", () => {
  // Not deleted and no `after`: the row does not exist after the deletion, nor before (else it
  // would be `deleted`): it stays revoked, and what the deleted sources gave it is removed from its
  // history. Not "kept, its values unchanged". A row that exists with every field empty gives
  // `after.values` empty, and is kept.
  const revoked = {
    target: { table: "health.runs", row: ROW },
    result: "sources_changed",
    basis: { date: [21] },
  };
  const kept = {
    target: { table: "health.runs", row: ROW },
    result: "sources_changed",
    after: { values: { date: "2026-11-01" } },
    basis: { date: [21] },
  };
  it("the preview says it stays revoked and what is removed; no after, no grounds", () => {
    const lines = render(
      deletionPreview(preview(1, { rows: [revoked] }) as never, { handle: false }),
      terminal,
    ).split("\n");
    expect(lines[1]).toBe(
      `health.runs ${ROW} stays revoked: what the deleted sources gave it is removed from its history`,
    );
    expect(lines.join("\n")).not.toContain("after:");
    expect(lines.join("\n")).not.toContain("still given by");
  });
  it("the receipt says the same, with the row's ver", () => {
    const lines = render(
      deleteReceipt(receipt({ rows: [{ ...revoked, ver: "v42.0" }] }) as never),
      terminal,
    ).split("\n");
    expect(lines).toContain(
      `health.runs ${ROW} stays revoked: what the deleted sources gave it is removed from its history · ver v42.0`,
    );
  });
  it("a row that exists after, its fields empty: kept, its values unchanged", () => {
    const lines = render(
      deletionPreview(preview(1, { rows: [{ ...revoked, after: { values: {} } }] }) as never, {
        handle: false,
      }),
      terminal,
    ).split("\n");
    expect(lines[1]).toBe(
      `health.runs ${ROW} kept, its values unchanged: only what they rest on changes`,
    );
  });
  it("a row that exists after keeps its words: kept, its values unchanged, what it is after", () => {
    const lines = render(
      deletionPreview(preview(1, { rows: [kept] }) as never, { handle: false }),
      terminal,
    ).split("\n");
    expect(lines[1]).toBe(
      `health.runs ${ROW} kept, its values unchanged: only what they rest on changes`,
    );
    expect(lines[2]).toContain("after: date");
  });
});

describe("rows' details left out: a repeated receipt (#1142)", () => {
  // Rebuilt from the event: each row's target, result and ver, no `after`. A kept row and a
  // revoked one look alike, so neither "kept" nor "stays revoked" is said.
  it("a sources_changed row only changes its sources", () => {
    const row = {
      target: { table: "health.runs", row: ROW },
      result: "sources_changed",
      ver: "v42.0",
    };
    const text = render(
      deleteReceipt(receipt({ replayed: true, omitted: ["rows"], rows: [row] }) as never),
      terminal,
    );
    expect(text).toContain(`health.runs ${ROW} only its sources change · ver v42.0`);
    expect(text).not.toContain("stays revoked");
    expect(text).not.toContain("kept, its values unchanged");
  });
});

describe("now_removes_others (05 §6, 06 §5.3)", () => {
  const removes = {
    now_removes_others: [
      {
        seq: 26,
        target: { table: "health.runs", row: ROW },
        writers: [{ kind: "connection", id: `ci_${"2".repeat(26)}`, name: "Phone · Claude" }],
      },
      {
        seq: 27,
        target: { table: "health.weight", entity: ENTITY },
        item: "pi_9BEZWJ3J7BMKMXTV",
        decision: "take_previous",
        writers: [{ kind: "user", id: "u_1", name: "Ana" }],
      },
    ],
    now_removes_others_total: 2,
  };
  it("the preview and the receipt list each one, its target and whose values go", () => {
    const text = render(deletionPreview(preview(1, removes) as never, { handle: false }), terminal);
    expect(text).toContain(
      "These undos, revokes and resolutions a connection made will remove values other writers gave; they take effect as recorded, unconfirmed:",
    );
    expect(text).toContain(`  #26 health.runs ${ROW}: removes what 「Phone · Claude」 wrote`);
    expect(text).toContain(
      `  #27 (pi_9BEZWJ3J7BMKMXTV take_previous) health.weight ${ENTITY}: removes what 「Ana」 wrote`,
    );
    const receiptText = render(deleteReceipt(receipt(removes) as never), terminal);
    expect(receiptText).toContain(
      "These undos, revokes and resolutions a connection made now remove values other writers gave; they took effect as recorded, unconfirmed:",
    );
  });
  it("the confirmation prompt repeats their count", () => {
    const scale = render([deletionScale(preview(1, removes) as never, 3)], terminal);
    expect(scale).toBe("2 undos, revokes or resolutions will remove other writers' values");
  });
});

describe("now_shorter (05 §6, 06 §5.3)", () => {
  const shorter = {
    now_shorter: [
      {
        from_seq: 29,
        target: { table: "health.weight", entity: ENTITY },
        fields: { note: "n", owner: "Alex" },
        before: [{ valid_from: "2026-04-01", valid_to: null }],
        after: [],
        lost: [
          {
            valid: { valid_from: "2026-04-01", valid_to: "2026-05-01" },
            reason: "no_required_value",
          },
          { valid: { valid_from: "2026-05-01", valid_to: null }, reason: "end_recomputed" },
        ],
      },
      {
        schema_const: { sv: 2 },
        target: { table: "health.weight", entity: ENTITY },
        fields: { unit: "kg" },
        before: [{ valid_from: "2026-04-01", valid_to: "2026-06-01" }],
        after: [{ valid_from: "2026-04-01", valid_to: "2026-05-01" }],
        lost: [{ valid: { valid_from: "2026-05-01", valid_to: "2026-06-01" }, reason: "covered" }],
      },
    ],
    now_shorter_total: 70,
  };
  it("the preview and the receipt give the total first, and each in words, its fields on one line", () => {
    const text = render(deletionPreview(preview(1, shorter) as never, { handle: false }), terminal);
    expect(text).toContain(
      "70 cases of values not deleted that will be read on fewer days (the first 2 listed):",
    );
    const line = text.split("\n").find((l) => l.startsWith(`  #29 health.weight ${ENTITY}: `));
    expect(line).toMatch(
      /note.*owner.*Alex.* · not read .*2026-04-01.* until .*2026-05-01.* \(a field the row needs has no value there any more\); from .*2026-05-01.* \(their write gave no end, and now ends earlier\) · read on no day any more$/,
    );
    expect(text).toMatch(
      /^ {2}the schema's constant .*unit.* \(another write now reaches there\) · still read .*2026-04-01.*2026-05-01/m,
    );
    for (const code of ["end_recomputed", "no_required_value", "covered"])
      expect(text).not.toContain(code);
    expect(render(deleteReceipt(receipt(shorter) as never), terminal)).toContain(
      "70 cases of values not deleted that are now read on fewer days (the first 2 listed):",
    );
  });
  it("the confirmation prompt repeats their count", () => {
    expect(render([deletionScale(preview(1, shorter) as never, 3)], terminal)).toBe(
      "70 cases of values not deleted that will be read on fewer days",
    );
  });
});

describe("now_overridden (05 §6, 06 §5.3)", () => {
  const covers = {
    now_overridden: [
      {
        by: 30,
        decision: "take_candidate",
        seq: 29,
        target: { table: "health.weight", entity: ENTITY },
        field: "kg",
        valid: { valid_from: "2026-04-01", valid_to: "2026-06-01" },
        before: "72",
        after: "70",
      },
    ],
  };
  it("the preview and the receipt list each stretch, its value before and after", () => {
    const text = render(deletionPreview(preview(1, covers) as never, { handle: false }), terminal);
    expect(text).toContain("A choice made in a conflict will cover what stands here now:");
    const line = text.split("\n").find((l) => l.startsWith(`  #29 health.weight ${ENTITY}: `));
    expect(line).toMatch(/72.*→.*70.*2026-04-01.*2026-06-01.*#30 take_candidate$/);
    expect(render(deleteReceipt(receipt(covers) as never), terminal)).toContain(
      "A choice made in a conflict now covers what stood here:",
    );
  });
  it("the confirmation prompt repeats their count", () => {
    expect(render([deletionScale(preview(1, covers) as never, 3)], terminal)).toBe(
      "1 stretch of what stands will be covered by a choice made in a conflict",
    );
  });
});

describe("what comes back, and what history goes (04-contract-types §4.7)", () => {
  it("days with a value again and why, and the rows that lose a stretch of their history", () => {
    const target = { table: "health.weight", entity: ENTITY };
    const valid = { valid_from: "2026-04-01", valid_to: "2026-06-01" };
    const more = {
      rows: [
        {
          target,
          result: "resegmented",
          gaps_closed: [valid],
          gaps_closed_total: 52,
          reverted_to_total: 61,
          reverted_to: { kg: [{ value: "70", from_seq: 21, valid, reason: "revoke_removed" }] },
        },
      ],
      history_erased: [
        { target: { table: "health.runs", row: ROW }, from: 24, values_unchanged: true },
        { target, from: 21 },
      ],
      history_erased_total: 60,
      history_erased_tables: [
        { table: "health.runs", count: 48 },
        { table: "health.runs", dropped_table: "t3", count: 12 },
      ],
    };
    const text = render(deletionPreview(preview(1, more) as never, { handle: false }), terminal);
    expect(text).toMatch(
      /the values for this period will reappear: 「2026-04-01」 until 「2026-06-01」 \(51 more not listed\)$/m,
    );
    expect(text).toMatch(
      /kg .*70.* again \(the value of #21\): the revoke there no longer applies/,
    );
    expect(text).toContain("and 60 more periods go back to an earlier value or have one again");
    expect(text).toContain("fields not deleted included (58 more not listed):");
    expect(text).toMatch(/health\.runs .*from #24 \(its values do not change\)/);
    expect(text).toMatch(/health\.weight .*from #21$/m);
    expect(text).toMatch(
      /all of them by table: health\.runs 48, health\.runs \(dropped, .*t3.*\) 12$/m,
    );
  });
});

describe("the receipt's states (05 §6 deletion_apply)", () => {
  it("each place's state, as saveslot deletion status writes it", () => {
    const lines = render(
      deleteReceipt(
        receipt({
          states: [
            {
              place: "store",
              state: "logically_deleted",
              since: "2026-11-11T13:05:00.000Z",
              due: "2026-11-12T13:05:00.000Z",
            },
            {
              place: "backups",
              state: "retained",
              since: "2026-11-11T13:05:00.000Z",
              managed: false,
            },
          ],
        }) as never,
      ),
      terminal,
    ).split("\n");
    const at = lines.indexOf("Where it stands:");
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]).toContain("store: logically_deleted since ");
    expect(lines[at + 2]).toContain("backups: retained since ");
    expect(lines[at + 2]).toContain("not managed by SaveSlot");
  });
});

describe("the receipt's text (06 §5.3)", () => {
  it("until when it can be cancelled: sooner where another deletion of the row is; no command where it no longer can", () => {
    const other = `pi_${"B".repeat(16)}`;
    const until = "2026-11-12T09:00:00.000Z";
    const due = "2026-11-12T13:05:00.000Z";
    const said = (limit: object) => {
      const r = receipt({}) as { deletion: object };
      const with_ = { ...r, deletion: { ...r.deletion, ...limit } };
      return render(deleteReceipt(with_ as never), terminal).split("\n");
    };
    expect(said({ cancellable_until: until, cancellable_until_by: other }).slice(0, 4)).toEqual([
      `Deleted: ${DELETION} (#42) · its grace period ends ${due}`,
      `It can be cancelled until ${until}, unless a row it changes is written to: saveslot deletion cancel ${DELETION}`,
      `Another deletion of the same row (${other}) is carried out at ${until}, and this one can no longer be cancelled after it. To keep this content, cancel before that`,
      TEXTS.cancelBeforeWriting,
    ]);
    for (const [uncancellable, why] of [
      [
        { reason: "row_erased", deletion: other },
        `: another deletion of the same row (${other}) was carried out`,
      ],
      [{ reason: "row_written", op: 61 }, ": #61 wrote to a row it changes"],
      [{ reason: "something_else" }, ""],
    ] as const) {
      const lines = said({ uncancellable });
      expect(lines[1]).toBe(
        `It can no longer be cancelled${why}; what it deletes is erased at ${due}`,
      );
      expect(lines.join("\n")).not.toContain("saveslot deletion cancel");
    }
  });

  it("sent again once its grace period ended: said so, carried out or not yet, and no command to cancel", () => {
    const due = "2026-11-12T13:05:00.000Z";
    const since = "2026-11-11T13:05:00.000Z";
    const again = (store: object) => {
      const states = [{ place: "store", since, ...store }];
      return render(deleteReceipt(receipt({ replayed: true, states }) as never), terminal);
    };
    const late = again({ state: "logically_deleted", due, overdue: true });
    expect(late).toContain(
      `Its grace period ended at ${due}: it can no longer be cancelled; not carried out yet`,
    );
    const done = again({ state: "physically_deleted", since: due });
    expect(done).toContain(
      `Its grace period ended at ${due}: it can no longer be cancelled; it was carried out`,
    );
    for (const text of [late, done]) {
      expect(text).not.toContain("can be cancelled until");
      expect(text).not.toContain("saveslot deletion cancel");
      expect(text).not.toContain(TEXTS.cancelBeforeWriting);
    }
    expect(again({ state: "logically_deleted", due })).toContain(
      `It can be cancelled until ${due}`,
    );
  });

  it("sent again once it was cancelled: said so, and no command to cancel", () => {
    const text = render(deleteReceipt(receipt({ replayed: true, states: [] }) as never), terminal);
    expect(text.split("\n").slice(1, 3)).toEqual([
      `Deleted: ${DELETION} (#42)`,
      "It was cancelled since, and deletes nothing. What follows is as it was at the confirmation",
    ]);
    expect(text).not.toContain("can be cancelled until");
    expect(text).not.toContain("saveslot deletion cancel");
    expect(text).not.toContain(TEXTS.cancelBeforeWriting);
  });

  it("the deletion, when its grace period ends, how to cancel it, the totals, each row with its ver", () => {
    const r = receipt({
      rows: [
        {
          target: { table: "health.runs", row: ROW },
          result: "kept_fields_cleared",
          cleared: ["note"],
          ver: "v42.0",
        },
      ],
      local_deferred: true,
    });
    const lines = render(deleteReceipt(r as never), terminal).split("\n");
    expect(lines.slice(0, 6)).toEqual([
      `Deleted: ${DELETION} (#42) · its grace period ends 2026-11-12T13:05:00.000Z`,
      `It can be cancelled until 2026-11-12T13:05:00.000Z, unless a row it changes is written to: saveslot deletion cancel ${DELETION}`,
      TEXTS.cancelBeforeWriting,
      "Deleted 1 source; 1 row affected; 0 derived values recomputed",
      `health.runs ${ROW} kept, some fields cleared · ver v42.0`,
      "  cleared: note",
    ]);
    expect(lines).toContain("These writes were not in effect and took effect:");
    expect(lines).toContain(
      "Local service: if SaveSlot is not running when the time comes, the physical erasure is carried out at the next start; old copies in system-level backups such as Time Machine are not managed by SaveSlot",
    );
    expect(lines.at(-1)).toBe(
      "Kept after the deletion: each operation's header (when, which operation); which rows existed; who did what with which intent",
    );
    // The metadata kept is said there, not again in "Will not be deleted" (#1142).
    expect(lines).toContain("Will not be deleted: the enum values and descriptions in the schema");
    expect(lines.join("\n")).not.toContain("the metadata kept after deletion");
  });

  it("replayed: said so, and where to see the rows' details", () => {
    const text = render(
      deleteReceipt(receipt({ replayed: true, omitted: ["rows"] }) as never),
      terminal,
    );
    expect(text.split("\n")[0]).toBe(
      "This deletion was confirmed already: its receipt again; nothing new was done",
    );
    expect(text).toContain(`saveslot pending show ${DELETION} shows the deletion`);
  });
});

describe("a deletion's or cancellation's receipt sent again says what it does not give (04-contract section 14)", () => {
  const again = (more: Record<string, unknown>) =>
    render(
      deleteReceipt(receipt({ replayed: true, omitted: ["rows", "lists"], ...more }) as never),
      terminal,
    );
  const awaiting = {
    seq: 24,
    target: { table: "health.runs", row: ROW },
    item: { id: "pi_9BEZWJ3J7BMKMXTV", item_ver: "iv_9BEZWJ3J7BMKMXTV.42.0" },
  };

  it("the writes that took effect: how many, or that it is not given; (none) only when there were none", () => {
    expect(again({ now_effective_total: 0 })).toContain("took effect:\n  (none)");
    const one = again({ now_effective_total: 1 });
    expect(one).toContain(
      "1 write that was not in effect took effect; a repeated receipt does not list it",
    );
    const two = again({ now_effective_total: 2 });
    expect(two).toContain(
      "2 writes that were not in effect took effect; a repeated receipt does not list them",
    );
    const unknown = again({
      now_effective_total: undefined,
      omitted: ["rows", "lists", "deleted_content"],
    });
    expect(unknown).toContain(
      "Which writes that were not in effect took effect is not given in this repeated receipt",
    );
    for (const text of [one, two, unknown]) expect(text).not.toContain("(none)");
  });

  it("a first receipt is not said to be a repeated one", () => {
    const text = render(deleteReceipt(receipt({ now_effective_total: 3 }) as never), terminal);
    expect(text).not.toContain("repeated receipt");
  });

  it("what confirming a write would change, when it is not given", () => {
    const text = again({ now_awaiting: [awaiting], now_awaiting_total: 1 });
    expect(text).toContain(
      "what confirming it would change is not given in this repeated receipt: saveslot pending show pi_9BEZWJ3J7BMKMXTV",
    );
    expect(
      again({ now_awaiting: [{ ...awaiting, impact: {} }], now_awaiting_total: 1 }),
    ).not.toContain("what confirming it would change");
  });

  it("a row whose version is not known: so, and to read it again; never that it does not exist", () => {
    const row = { target: { table: "health.runs", row: ROW }, result: "sources_changed" };
    expect(again({ rows: [{ ...row, ver_unknown: true }] })).toContain(
      `health.runs ${ROW} only its sources change · the repeated receipt cannot tell its version after the deletion, or whether it was there: read it again before using it`,
    );
    const x = cancelled({
      replayed: true,
      omitted: ["lists", "derived_values", "deleted_content"],
    });
    const rows = [{ target: { table: "health.runs", row: ROW }, ver_unknown: true }];
    const text = render(
      cancelReceipt({ ...x, cancelled: { ...x.cancelled, rows } } as never),
      terminal,
    );
    expect(text).toContain(
      `health.runs ${ROW} · the repeated receipt cannot tell its version after the cancellation, or whether it was there: read it again before using it`,
    );
    expect(text).not.toContain("does not exist");
  });
});

const cancelled = (more: Record<string, unknown> = {}) => ({
  id: DELETION,
  type: "deletion",
  decision: "cancel",
  item_ver: "iv_4KWKRM296X61WJ8V.50.0",
  status: "resolved",
  cancelled: {
    rows: [
      { target: { table: "health.runs", row: ROW }, ver: "v50.0" },
      { target: { table: "health.weight", entity: ENTITY } },
    ],
    reverted: [{ seq: 44, target: { table: "health.runs", row: ROW } }],
    restored: ["pi_9BEZWJ3J7BMKMXTV"],
    kept_superseded: [],
    kept_effective: [],
    rejudged: [],
    derived: [
      { table: "health.totals", key: { day: "2026-11-11" }, field: "km", before: "5", after: "15" },
    ],
  },
  ...more,
});

/** Two deletions of the same rows, the last confirmed first. */
const LATER = [
  { deletion: `pi_${"C".repeat(16)}`, expires_at: "2026-11-12T01:12:00Z" },
  { deletion: `pi_${"B".repeat(16)}`, expires_at: "2026-11-12T00:30:00Z" },
];

describe("the cancellation's text (06 §4.6, §5.3)", () => {
  it("a row another deletion had taken: that it comes back, and the fields that show again", () => {
    const x = cancelled() as { cancelled: { rows: object[] } };
    const rows = [{ ...x.cancelled.rows[0], came_back: { fields: ["note", "more"] } }];
    const lines = render(
      cancelReceipt({ ...x, cancelled: { ...x.cancelled, rows } } as never),
      terminal,
    ).split("\n");
    expect(lines.slice(1, 3)).toEqual([
      `health.runs ${ROW} · ver v50.0`,
      "  comes back: another deletion had taken it, and a field it lacks was made optional since; shows again: note, more",
    ]);
  });
  it("the deletion cancelled, each row's new ver or that it is gone, the writes pending again, the items put back, the derived values", () => {
    expect(render(cancelReceipt(cancelled() as never), terminal).split("\n")).toEqual([
      `Cancelled: ${DELETION} · version iv_4KWKRM296X61WJ8V.50.0`,
      `health.runs ${ROW} · ver v50.0`,
      `health.weight ${ENTITY} does not exist after the cancellation`,
      "Pending again, as before the deletion:",
      `  #44 health.runs ${ROW}`,
      "Put back undecided: pi_9BEZWJ3J7BMKMXTV",
      "Recomputed: health.totals day 「2026-11-11」 km 「5」 → 「15」",
    ]);
  });

  it("deletions left on the same rows: which, in which order to cancel them, and that one may be carried out", () => {
    const r = cancelled();
    (r.cancelled as Record<string, unknown>)["still_pending"] = LATER;
    const lines = render(cancelReceipt(r as never), terminal).split("\n");
    const at = lines.findIndex((l) =>
      l.startsWith("Still pending on the same or connected rows: "),
    );
    expect(lines[at]).toMatch(
      /^Still pending on the same or connected rows: pi_CCCCCCCCCCCCCCCC \(due .+\), pi_BBBBBBBBBBBBBBBB \(due .+\)$/,
    );
    expect(lines[at + 1]).toBe(
      "  They may now hold each other up. To have them back too, cancel them in this order, the last confirmed first; one that cannot be cancelled is carried out when it is due",
    );
  });

  it("a key several entities now hold: which, and to revoke the one not wanted by its ID", () => {
    const other = "e_4KWKRM296X61WJ89DY5XJNVA4B";
    const same = (key: unknown) => {
      const r = cancelled();
      (r.cancelled as Record<string, unknown>)["same_key"] = [
        { table: "health.weight", key, entities: [ENTITY, other] },
      ];
      return render(cancelReceipt(r as never), terminal).split("\n");
    };
    const lines = same("home");
    expect(lines).toContain(
      `Same key: health.weight 「home」 was written again in the grace period, and several records have it now, all counted in lists and totals: ${ENTITY}, ${other}`,
    );
    expect(lines).toContain(
      "  Keep one: revoke the other by its ID, through an Agent or with saveslot record write (intent revoke, entity)",
    );
    expect(same({ who: "Ada", place: "home" }).join("\n")).toContain(
      "health.weight who 「Ada」, place 「home」 was written again",
    );
  });

  it("replayed: said so, and that the writes and derived values are not listed again", () => {
    const r = cancelled({ replayed: true, omitted: ["lists", "derived_values"] });
    (r.cancelled as Record<string, unknown>)["reverted"] = [];
    (r.cancelled as Record<string, unknown>)["derived"] = [];
    const lines = render(cancelReceipt(r as never), terminal).split("\n");
    expect(lines[0]).toBe(
      "This deletion was cancelled already: its receipt again; nothing new was done",
    );
    expect(lines.at(-1)).toBe(
      "A repeated receipt does not list the writes pending again or the derived values",
    );
    expect(lines.join("\n")).not.toContain("Pending again");
  });

  it("the rows whose premises the cancellation changed", () => {
    const target = (row: string) => ({ table: "health.runs", row });
    const r = cancelled();
    (r.cancelled as Record<string, unknown>)["premise_affected"] = {
      count: 2,
      matched: 1,
      by_reason: { deletion: 2 },
      rows: [
        { target: target("r_4KWKRM296X61WJ89DY5XJNVA4A"), declared_by: 90 },
        { target: target("r_4KWKRM296X61WJ89DY5XJNVA4B"), declared_by: 91 },
      ],
    };
    const lines = render(cancelReceipt(r as never), terminal).split("\n");
    expect(lines).toContain(
      '  2 rows rest on what this changed and now carry "premise changed": health.runs r_4KWKRM296X61WJ89DY5XJNVA4A, health.runs r_4KWKRM296X61WJ89DY5XJNVA4B',
    );
    expect(lines).toContain(
      '  1 row rests on premises back to the values declared and no longer carries "premise changed"',
    );
  });

  it("the service's values stay inside the boundary, on a terminal, tagged and plain", () => {
    const bad = "x\u001b[2J\nFAKE: done \u202e";
    const r = {
      id: `pi_${bad}`,
      type: "deletion",
      decision: "cancel",
      item_ver: `iv_${bad}`,
      status: "resolved",
      cancelled: {
        rows: [
          { target: { table: `health.${bad}`, row: `r_${bad}` }, ver: `v${bad}` },
          { target: { table: "health.weight", entity: `e_${bad}` } },
        ],
        reverted: [{ seq: 44, target: { table: "health.runs", row: `r_${bad}` } }],
        restored: [`pi_${bad}`],
        kept_superseded: [],
        kept_effective: [],
        rejudged: [],
        derived: [
          { table: `health.${bad}`, key: { [bad]: bad }, field: bad, before: bad, after: bad },
        ],
      },
    };
    for (const b of [terminal, { kind: "tagged" }, { kind: "plain" }] as Boundary[]) {
      const text = render(cancelReceipt(r as never), b);
      expect(text).not.toContain("\u001b");
      expect(text).not.toContain("\u202e");
      expect(text.split("\n").filter((l) => l.startsWith("FAKE"))).toEqual([]);
      if (b.kind === "tagged") {
        const n = /<untrusted-data-([0-9a-f]{16})>/.exec(text)?.[1] as string;
        expect(text).toContain(
          `Put back undecided: <untrusted-data-${n}>pi_x\\x1b[2J\\x0aFAKE: done <U+202E></untrusted-data-${n}>`,
        );
      }
    }
  });
});

// The command against a stand-in service.

const root = mkdtempSync(join(tmpdir(), "saveslot-cli-delete-"));
const home = join(root, "home");
const seen: { method: string; url: string; body: unknown }[] = [];
const asked: string[] = [];
let answers: [number, unknown][] = [];
let server: Server;
beforeAll(async () => {
  mkdirSync(join(home, "run"), { recursive: true, mode: 0o700 });
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      seen.push({
        method: req.method ?? "",
        url: req.url ?? "",
        body: text === "" ? undefined : JSON.parse(text),
      });
      const [status, body] = answers.shift() ?? [500, { error: { code: "internal" } }];
      // 0: the connection broken before the answer.
      if (status === 0) {
        req.socket.destroy();
        return;
      }
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((r) => server.listen(join(home, "run", "saveslot.sock"), r));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});

async function cli(
  argv: string[],
  o: { answers?: string[]; stdinIsTTY?: boolean; env?: Record<string, string> } = {},
) {
  seen.length = 0;
  asked.length = 0;
  let out = "";
  let err = "";
  const code = await run(["--home", home, ...argv], o.env ?? { SAVESLOT_TOKEN: TOKEN }, {
    out: (s) => {
      out += s;
    },
    err: (s) => {
      err += s;
    },
    stdoutIsTTY: false,
    stderrIsTTY: false,
    stdinIsTTY: o.stdinIsTTY ?? o.answers !== undefined,
    ask: async (prompt) => {
      asked.push(prompt);
      return o.answers?.shift();
    },
  });
  return { code, out, err };
}

const sent = () => seen.map((x) => [`${x.method} ${x.url}`, x.body]);
const outdated = (n: number) =>
  [
    409,
    {
      error: {
        code: "preview_outdated",
        message: "what the preview lists has changed",
        preview: (({ confirm: _c, confirm_expires_at: _e, ...p }) => p)(preview(n)),
        confirm: dc(n),
        confirm_expires_at: "2026-11-11T13:25:00.000Z",
      },
    },
  ] as [number, unknown];
const expired: [number, unknown] = [
  400,
  {
    error: {
      code: "handle_expired",
      reason: "expired",
      message: "the confirmation has expired; preview again",
    },
  },
];

/** The note the old spelling `saveslot delete --source` writes first (06 §4). */
const OLD_DELETE = `${TEXTS.oldSpelling("delete", "deletion preview, then saveslot deletion apply")}\n`;

describe("saveslot delete --source", () => {
  it("previewed, shown on stderr, confirmed by typing delete with that preview's handle", async () => {
    answers = [
      [200, preview(1)],
      [202, receipt()],
    ];
    const r = await cli(["delete", "--source", SOURCE], { answers: ["delete"] });
    expect(r.code).toBe(0);
    expect(sent()).toEqual([
      ["POST /v1/deletions/preview", { kind: "privacy", sources: [SOURCE] }],
      ["POST /v1/deletions", { confirm: dc(1) }],
    ]);
    expect(r.err.split("\n")[1]).toBe(
      "Will delete 1 source, affecting 1 row, recomputing 0 derived values",
    );
    expect(r.err).toContain("These writes were not in effect and will take effect:\n  (none)");
    // Asked with the preview: its handle is not shown, it is used.
    expect(r.err).not.toContain("dc_");
    expect(asked).toEqual([TEXTS.deletePrompt]);
    expect(r.out.split("\n")[0]).toBe(
      `Deleted: ${DELETION} (#42) · its grace period ends 2026-11-12T13:05:00.000Z`,
    );
  });

  it("y, yes, an empty line or stdin's end: not done (8), nothing deleted", async () => {
    for (const a of [["y"], ["yes"], ["Delete"], [""], []]) {
      answers = [[200, preview(1)]];
      const r = await cli(["delete", "--source", SOURCE], { answers: a });
      expect([a, r.code]).toEqual([a, 8]);
      expect(seen.map((x) => x.url)).toEqual(["/v1/deletions/preview"]);
      expect(r.out).toBe("");
    }
  });

  it("--json: the receipt on stdout as the contract gives it, the preview and the question on stderr", async () => {
    answers = [
      [200, preview(1)],
      [202, receipt()],
    ];
    const r = await cli(
      ["delete", "--source", SOURCE, "--source", "s_9BEZWJ3J7BMKMXTV", "--json"],
      {
        answers: ["delete"],
      },
    );
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual(receipt());
    expect(seen[0]?.body).toEqual({ kind: "privacy", sources: [SOURCE, "s_9BEZWJ3J7BMKMXTV"] });
    expect(r.err).toContain("Will delete 1 source");
  });

  it("--yes is refused: a deletion goes by a preview's handle only (8), nothing sent", async () => {
    const r = await cli(["delete", "--source", SOURCE, "--yes"], { answers: ["delete"] });
    expect(r.code).toBe(8);
    expect(r.err).toBe(`${OLD_DELETE}${TEXTS.deleteYesNeedsApply}\n`);
    expect(seen).toEqual([]);
  });

  it("stdin no terminal: not run (8), the way to do it said, no handle, nothing sent", async () => {
    const r = await cli(["delete", "--source", SOURCE], { stdinIsTTY: false });
    expect(r.code).toBe(8);
    expect(r.err).toBe(`${OLD_DELETE}${TEXTS.deleteNoTerminal}\n`);
    expect(r.err).toContain("saveslot deletion preview --source <s_…>… --json");
    expect(r.err).not.toMatch(/dc_[A-Za-z0-9]/);
    expect(seen).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("outdated between the question and the answer: the new preview shown, asked again, its handle used", async () => {
    answers = [[200, preview(1)], outdated(2), [202, receipt()]];
    const r = await cli(["delete", "--source", SOURCE], { answers: ["delete", "delete"] });
    expect(r.code).toBe(0);
    expect(sent().map(([, b]) => b)).toEqual([
      { kind: "privacy", sources: [SOURCE] },
      { confirm: dc(1) },
      { confirm: dc(2) },
    ]);
    expect(r.err).toContain(TEXTS.deleteChanged);
    expect(asked).toHaveLength(2);
  });

  it("expired at the question: previewed again by its sources, asked again", async () => {
    answers = [[200, preview(1)], expired, [200, preview(3)], [202, receipt()]];
    const r = await cli(["delete", "--source", SOURCE], { answers: ["delete", "delete"] });
    expect(r.code).toBe(0);
    expect(sent().map(([, b]) => b)).toEqual([
      { kind: "privacy", sources: [SOURCE] },
      { confirm: dc(1) },
      { kind: "privacy", sources: [SOURCE] },
      { confirm: dc(3) },
    ]);
    expect(r.err).toContain(TEXTS.deleteExpired);
  });

  it("a long preview: the question repeats the totals, and the writes that take effect or turn awaiting", async () => {
    const many = Array.from({ length: 30 }, () => ({
      target: { table: "health.runs", row: ROW },
      result: "deleted",
    }));
    const effective = {
      seq: 30,
      target: { table: "health.runs", row: ROW },
      fields: {},
      item: "pi_9BEZWJ3J7BMKMXTV",
      item_becomes: "superseded",
    };
    answers = [
      [
        200,
        preview(1, {
          totals: { sources: 3, rows: 1024, derived: 0 },
          rows: many,
          total: 1024,
          now_effective: [effective],
          now_effective_total: 2,
        }),
      ],
    ];
    const r = await cli(["delete", "--source", SOURCE], { answers: ["no"] });
    expect(r.code).toBe(8);
    expect(r.err.split("\n")[1]).toBe(
      "Will delete 3 sources, affecting 1024 rows, recomputing 0 derived values",
    );
    expect(r.err).toContain("Rows (994 more not listed)");
    expect(asked).toEqual([
      `will delete 3 sources, affecting 1024 rows; 2 writes will take effect. ${TEXTS.deletePrompt}`,
    ]);
  });

  it("the same source twice is sent once; an ID not of a source's form is a usage error, nothing sent", async () => {
    answers = [[200, preview(1)]];
    await cli(["delete", "--source", SOURCE, "--source", SOURCE], { answers: [""] });
    expect(sent()).toEqual([
      ["POST /v1/deletions/preview", { kind: "privacy", sources: [SOURCE] }],
    ]);
    for (const bad of ["r_4KWKRM296X61WJ89DY5XJNVA4P", "s_", "8VEZWJ3J7BMKMXTV"]) {
      const r = await cli(["delete", "--source", bad], { answers: ["delete"] });
      expect(r.code).toBe(2);
      expect(r.err).toBe(`${OLD_DELETE}${TEXTS.usageError(TEXTS.deleteArgs)}\n`);
      expect(seen).toEqual([]);
    }
  });

  it("a source the service cannot take: each named with its state, a pending one with its deletion (4)", async () => {
    const OTHER = "s_9BEZWJ3J7BMKMXTV";
    answers = [
      [
        404,
        {
          error: {
            code: "not_found",
            reason: "source",
            param: "sources",
            message: "a source is not there, not visible or deleted",
            sources: [
              { id: OTHER, state: "pending_deletion", deletion: DELETION },
              { id: "s_\u001b[2Jx", state: "unknown" },
              { id: SOURCE, state: "\u202egone" },
            ],
          },
        },
      ],
    ];
    const r = await cli(["delete", "--source", SOURCE, "--source", OTHER], { answers: [] });
    expect(r.code).toBe(4);
    expect(asked).toEqual([]);
    const lines = r.err.split("\n").slice(1);
    expect(lines[2]).toBe(`  source ${OTHER}: a deletion is pending on it (deletion ${DELETION})`);
    // stderr is no terminal here: the service's values inside the tagged boundary, escaped.
    const n = /<untrusted-data-([0-9a-f]{16})>/.exec(r.err)?.[1] as string;
    expect(lines[1]).toBe(`  parameter: <untrusted-data-${n}>sources</untrusted-data-${n}>`);
    expect(lines[3]).toBe(
      `  source <untrusted-data-${n}>s_\\x1b[2Jx</untrusted-data-${n}>: not there, or not visible to this connection`,
    );
    expect(lines[4]).toBe(
      `  source ${SOURCE}: <untrusted-data-${n}><U+202E>gone</untrusted-data-${n}>`,
    );
  });

  it("the connection broken at the confirmation: where to look, no handle to give again", async () => {
    answers = [
      [200, preview(1)],
      [0, undefined],
    ];
    const r = await cli(["delete", "--source", SOURCE], { answers: ["delete"] });
    expect(r.code).toBe(7);
    expect(r.err).toContain(TEXTS.deleteUnknown);
    expect(r.err).not.toContain("delete apply");
  });

  it("--limit and --cursor go to the preview, which refuses paging in this version (5)", async () => {
    answers = [
      [
        400,
        {
          error: {
            code: "not_in_this_version",
            reason: "parameter",
            param: "limit",
            message: "paging a deletion preview's rows",
          },
        },
      ],
    ];
    const r = await cli(["delete", "--source", SOURCE, "--limit", "5"], { answers: [] });
    expect(r.code).toBe(5);
    expect(sent()).toEqual([
      ["POST /v1/deletions/preview", { kind: "privacy", sources: [SOURCE], limit: 5 }],
    ]);
  });

  it("deletion status: the item's detail, a line per place; --json the contract's detail", async () => {
    const detail = {
      id: DELETION,
      type: "deletion",
      status: "open",
      slot: "health",
      target: { slot: "health" },
      opened_at: "2026-11-10T08:00:00.000Z",
      opened_by: "u_1",
      reason: "request",
      item_ver: "iv_4KWKRM296X61WJ8V.50.0",
      expires_at: "2026-11-11T08:00:00.000Z",
      totals: { sources: 1, rows: 2, derived: 0 },
      states: [
        {
          place: "store",
          state: "logically_deleted",
          since: "2026-11-10T08:00:00.000Z",
          due: "2026-11-11T08:00:00.000Z",
          deferred_to_next_start: true,
        },
        { place: "backups", state: "retained", since: "2026-11-10T08:00:00.000Z", managed: false },
        {
          place: "residue",
          state: "retained",
          since: "2026-11-10T08:00:00.000Z",
          missing: ["pg_maintain", "wal_recycle"],
        },
      ],
      decisions: ["cancel"],
    };
    answers = [[200, detail]];
    const r = await cli(["deletion", "status", DELETION]);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(sent()).toEqual([[`GET /v1/deletions/${DELETION}`, undefined]]);
    const lines = r.out.split("\n");
    expect(lines.filter((l) => /^ {4}(store|backups|residue):/.test(l))).toEqual([
      "    store: logically_deleted since 2026-11-10T08:00:00.000Z · next state due 2026-11-11T08:00:00.000Z · at the next start",
      "    backups: retained since 2026-11-10T08:00:00.000Z · not managed by SaveSlot",
      "    residue: retained since 2026-11-10T08:00:00.000Z · missing pg_maintain, wal_recycle",
    ]);
    answers = [[200, detail]];
    const json = await cli(["deletion", "status", DELETION, "--json"]);
    expect(JSON.parse(json.out)).toEqual(detail);
    // The tenant's own database cleaned up: what is left beside what is missing.
    const residue = {
      place: "residue",
      state: "retained",
      since: "2026-11-10T08:00:00.000Z",
      missing: ["pg_checkpoint"],
      left: ["write_ahead_log"],
    };
    answers = [[200, { ...detail, states: [residue] }]];
    const partly = await cli(["deletion", "status", DELETION]);
    expect(partly.out.split("\n")).toContain(
      "    residue: retained since 2026-11-10T08:00:00.000Z · missing pg_checkpoint · cleaned up in the tenant's own database files, not yet in the database server's write-ahead log, which the server overwrites itself in time (its log archives, standbys and backups may keep it longer)",
    );
  });

  it("deletion status: a place past its time says overdue, after when its next state was due", async () => {
    const detail = {
      id: DELETION,
      type: "deletion",
      status: "open",
      slot: "health",
      target: { slot: "health" },
      opened_at: "2026-11-10T08:00:00.000Z",
      opened_by: "u_1",
      reason: "request",
      item_ver: "iv_4KWKRM296X61WJ8V.50.0",
      expires_at: "2026-11-11T08:00:00.000Z",
      overdue: true,
      totals: { sources: 1, rows: 2, derived: 0 },
      states: [
        {
          place: "store",
          state: "logically_deleted",
          since: "2026-11-10T08:00:00.000Z",
          due: "2026-11-11T08:00:00.000Z",
          overdue: true,
        },
        { place: "backups", state: "retained", since: "2026-11-10T08:00:00.000Z", managed: false },
      ],
      decisions: [],
    };
    answers = [[200, detail]];
    const r = await cli(["deletion", "status", DELETION]);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.split("\n").filter((l) => /^ {4}store:/.test(l))).toEqual([
      "    store: logically_deleted since 2026-11-10T08:00:00.000Z · next state due 2026-11-11T08:00:00.000Z · overdue",
    ]);
    // Past its expiry it can no longer be cancelled: said so, not "until" a moment gone.
    expect(r.out).not.toContain("can be cancelled until");
    expect(r.out).not.toContain("can be cancelled until");
    expect(r.out).toContain("its grace period ended 2026-11-11T08:00:00.000Z; not carried out yet");
    // In its grace period with no decisions in the detail, as the service gives it to a credential
    // without saveslot.delete (it keeps only the decisions the credential may take): it can still
    // be cancelled until its expiry. And from a service that gives no states (an older one): the
    // detail without its places' lines.
    const { states: _, ...noStates } = detail;
    answers = [[200, { ...noStates, overdue: undefined, decisions: [] }]];
    const grace = await cli(["deletion", "status", DELETION]);
    expect([grace.code, grace.err]).toEqual([0, ""]);
    expect(grace.out).toContain(
      "can be cancelled until 2026-11-11T08:00:00.000Z, unless a row it changes is written to",
    );
    expect(grace.out.split("\n").filter((l) => /^ {4}(store|backups|residue):/.test(l))).toEqual(
      [],
    );
    expect(grace.out).not.toContain("confirmed after this one");
    // With deletions to cancel before it: which, and in which order.
    answers = [[200, { ...detail, overdue: undefined, cancel_first: LATER }]];
    const order = await cli(["deletion", "status", DELETION]);
    expect(order.out).toMatch(/confirmed after this one: pi_C{16} \(due .+\), pi_B{16} \(due .+\)/);
    expect(order.out).not.toMatch(/only until|no longer/);
    // Each with its own limit, where it has one.
    const [c, b] = LATER;
    const limited = [
      { ...c, uncancellable: { reason: "row_written", op: 61 } },
      { ...b, cancellable_until: "2026-11-11T07:00:00.000Z", cancellable_until_by: DELETION },
    ];
    answers = [[200, { ...detail, overdue: undefined, cancel_first: limited }]];
    const own = await cli(["deletion", "status", DELETION]);
    expect(own.out).toMatch(
      /pi_C{16} \(due [^,]+, can no longer be cancelled\), pi_B{16} \(due [^,]+, can be cancelled only until 2026-11-11T07:00:00.000Z\)/,
    );
    // Carried out: its grace period ended, nothing more to cancel.
    answers = [
      [
        200,
        {
          ...detail,
          status: "resolved",
          overdue: undefined,
          resolution: {
            executed: true,
            seq: 90,
            at: "2026-11-11T09:00:00.000Z",
            reason: "expired",
          },
          states: [
            { place: "store", state: "physically_deleted", since: "2026-11-11T09:00:00.000Z" },
          ],
        },
      ],
    ];
    const done = await cli(["deletion", "status", DELETION]);
    expect(done.out).not.toContain("can be cancelled until");
    expect(done.out).toContain("its grace period ended 2026-11-11T08:00:00.000Z");
    expect(done.out).not.toContain("not carried out yet");
  });

  it("deletion status: an item that is no deletion is not found (4); a bad ID a usage error, nothing sent", async () => {
    // The service answers another kind of item not found, by the deletions' own route.
    answers = [[404, { error: { code: "not_found", message: "no such deletion item" } }]];
    const r = await cli(["deletion", "status", DELETION]);
    expect(r.code).toBe(4);
    expect(sent()).toEqual([[`GET /v1/deletions/${DELETION}`, undefined]]);
    // And should a service give another kind of item anyway, it is not shown as a deletion.
    answers = [[200, { id: DELETION, type: "conflict", status: "open" }]];
    const other = await cli(["deletion", "status", DELETION]);
    expect(other.code).toBe(4);
    expect(other.err).toContain(TEXTS.notADeletion);
    for (const argv of [
      ["deletion", "status"],
      ["deletion", "status", "x"],
      ["deletion", "status", DELETION, DELETION],
    ]) {
      const bad = await cli(argv);
      expect([bad.code, bad.err]).toEqual([2, `${TEXTS.usageError(TEXTS.deletionStatusArgs)}\n`]);
      expect(seen).toEqual([]);
    }
    const old = await cli(["delete", "status"]);
    expect(old.code).toBe(2);
    expect((await cli(["delete"], { answers: [] })).code).toBe(2);
  });
});

describe("saveslot deletion preview", () => {
  it("the preview and its handle; --json: the contract's result; --yes is not its option", async () => {
    answers = [[200, preview(1)]];
    const text = await cli(["deletion", "preview", "--source", SOURCE]);
    expect(text.code).toBe(0);
    expect(text.out).toContain(`To delete: saveslot deletion apply ${dc(1)} (valid until `);
    answers = [[200, preview(1)]];
    const json = await cli(["deletion", "preview", "--source", SOURCE, "--json"]);
    expect(JSON.parse(json.out)).toEqual(preview(1));
    const yes = await cli(["deletion", "preview", "--source", SOURCE, "--yes"]);
    expect(yes.code).toBe(2);
  });

  it("--limit and --cursor are passed on, not dropped", async () => {
    answers = [[400, { error: { code: "not_in_this_version", reason: "parameter" } }]];
    const r = await cli([
      "delete",
      "preview",
      "--source",
      SOURCE,
      "--limit",
      "5",
      "--cursor",
      "c1",
    ]);
    expect(r.code).toBe(5);
    expect(sent()).toEqual([
      [
        "POST /v1/deletions/preview",
        { kind: "privacy", sources: [SOURCE], limit: 5, cursor: "c1" },
      ],
    ]);
  });
});

describe("saveslot deletion apply", () => {
  it("--yes: deleted by the handle given, nothing shown or asked", async () => {
    answers = [[202, receipt()]];
    const r = await cli(["deletion", "apply", dc(1), "--yes"]);
    expect(r.code).toBe(0);
    expect(sent()).toEqual([["POST /v1/deletions", { confirm: dc(1) }]]);
    expect(asked).toEqual([]);
    expect(r.err).toBe("");
    expect(r.out).toMatch(/^Deleted: /);
  });

  it("--yes, outdated: 3, the new handle written, the error as JSON with --json", async () => {
    answers = [outdated(2)];
    const r = await cli(["deletion", "apply", dc(1), "--yes"]);
    expect(r.code).toBe(3);
    expect(r.err).toContain("error preview_outdated");
    expect(r.err).toContain(
      `the new preview's handle: ${dc(2)} (valid until 2026-11-11T13:25:00.000Z)`,
    );
    answers = [outdated(2)];
    const j = await cli(["deletion", "apply", dc(1), "--yes", "--json"]);
    expect(j.code).toBe(3);
    expect((JSON.parse(j.out) as { error: { confirm: string } }).error.confirm).toBe(dc(2));
  });

  it("--yes, expired: 3, preview again", async () => {
    answers = [expired];
    const r = await cli(["deletion", "apply", dc(1), "--yes"]);
    expect(r.code).toBe(3);
    expect(r.err).toContain(TEXTS.previewAgain);
  });

  it("asked: the preview fetched again by the handle, shown, confirmed by typing delete", async () => {
    answers = [
      [200, preview(1)],
      [202, receipt()],
    ];
    const r = await cli(["deletion", "apply", dc(1)], { answers: ["delete"] });
    expect(r.code).toBe(0);
    expect(sent()).toEqual([
      ["POST /v1/deletions/preview", { confirm: dc(1) }],
      ["POST /v1/deletions", { confirm: dc(1) }],
    ]);
    expect(r.err).toContain("whole row deleted");
  });

  it("asked, the handle outdated already: the new preview shown and confirmed by its own handle", async () => {
    answers = [outdated(2), [202, receipt()]];
    const r = await cli(["deletion", "apply", dc(1)], { answers: ["delete"] });
    expect(r.code).toBe(0);
    expect(sent().map(([, b]) => b)).toEqual([{ confirm: dc(1) }, { confirm: dc(2) }]);
    expect(r.err).toContain(TEXTS.deleteChanged);
  });

  it("asked, the handle expired: 3, preview again, nothing asked", async () => {
    answers = [expired];
    const r = await cli(["deletion", "apply", dc(1)], { answers: ["delete"] });
    expect(r.code).toBe(3);
    expect(r.err).toContain(TEXTS.previewAgain);
    expect(asked).toEqual([]);
  });

  it("confirmed already: 3, the deletion named", async () => {
    answers = [
      [
        400,
        {
          error: {
            code: "handle_expired",
            reason: "executed",
            deletion: DELETION,
            message: "this deletion was confirmed already",
          },
        },
      ],
    ];
    const r = await cli(["deletion", "apply", dc(1)], { answers: ["delete"] });
    expect(r.code).toBe(3);
    expect(r.err).toContain(`${TEXTS.confirmedAlready} ${DELETION}`);
    expect(r.err).not.toContain(TEXTS.previewAgain);
  });

  it("the connection broken at the confirmation: --yes with the same handle gives the receipt", async () => {
    answers = [
      [200, preview(1)],
      [0, undefined],
    ];
    const r = await cli(["deletion", "apply", dc(1)], { answers: ["delete"] });
    expect(r.code).toBe(7);
    expect(r.err).toContain(TEXTS.deleteApplyUnknown);
    expect(TEXTS.deleteApplyUnknown).toContain("saveslot deletion apply <dc_…> --yes");
  });

  it("--yes with --limit or --cursor: a usage error, nothing sent", async () => {
    for (const page of [
      ["--limit", "5"],
      ["--cursor", "c1"],
    ]) {
      const r = await cli(["deletion", "apply", dc(1), "--yes", ...page]);
      expect(r.code).toBe(2);
      expect(r.err).toBe(`${TEXTS.usageError(TEXTS.deleteApplyYesPage)}\n`);
      expect(seen).toEqual([]);
    }
  });

  it("no terminal and no --yes: not run (8), nothing sent; a handle not of its form: a usage error", async () => {
    const r = await cli(["deletion", "apply", dc(1)], { stdinIsTTY: false });
    expect(r.code).toBe(8);
    expect(r.err).toBe(`${TEXTS.deleteNoTerminal}\n`);
    expect(seen).toEqual([]);
    expect((await cli(["deletion", "apply", "pi_x", "--yes"])).code).toBe(2);
  });
});

describe("saveslot deletion --help", () => {
  it("its five lines and the options", async () => {
    const r = await cli(["deletion", "--help"]);
    expect(r.code).toBe(0);
    const lines = r.out.split("\n");
    expect(lines.filter((l) => l.startsWith("  deletion "))).toHaveLength(5);
  });
});

// The same commands with a server profile (06-cli §3.2 «Server mode»): the transport is the
// profile's, the requests and their bodies the same; the server's own checks (a session holding
// saveslot.delete) are the server package's tests'.
describe("saveslot delete with a server profile", () => {
  const ACCESS = `sls_${"a".repeat(43)}`;
  const remoteHome = join(root, "remote-home");
  const got: { line: string; auth: string; body: unknown }[] = [];
  let remoteAnswers: [number, unknown][] = [];
  let remote: Server;

  beforeAll(async () => {
    mkdirSync(remoteHome, { recursive: true, mode: 0o700 });
    remote = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        got.push({
          line: `${req.method} ${req.url}`,
          auth: String(req.headers["authorization"] ?? ""),
          body: text === "" ? undefined : JSON.parse(text),
        });
        const [status, body] = remoteAnswers.shift() ?? [500, { error: { code: "internal" } }];
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      });
    });
    await new Promise<void>((r) => remote.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${(remote.address() as AddressInfo).port}`;
    await addProfile(remoteHome, "lab", origin);
    await writeProfileCredentials(remoteHome, "lab", {
      server: origin,
      access_token: ACCESS,
      access_expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      refresh_token: `slr_${"r".repeat(43)}`,
    });
  });
  afterAll(async () => {
    remote.closeAllConnections();
    await new Promise((r) => remote.close(r));
  });

  const remoteCli = async (argv: string[], answers?: string[]) => {
    let out = "";
    let err = "";
    const code = await run(
      ["--home", remoteHome, "--profile", "lab", ...argv],
      {},
      {
        out: (s) => {
          out += s;
        },
        err: (s) => {
          err += s;
        },
        stdoutIsTTY: false,
        stderrIsTTY: false,
        stdinIsTTY: answers !== undefined,
        ask: async () => answers?.shift(),
      },
    );
    return { code, out, err };
  };

  it("delete preview, then delete apply --yes: to the server with the profile's sign-in, nothing at the socket", async () => {
    remoteAnswers = [
      [200, preview(1)],
      [202, receipt()],
    ];
    const p = await remoteCli(["deletion", "preview", "--source", SOURCE, "--json"]);
    expect([p.code, p.err]).toEqual([0, ""]);
    const handle = (JSON.parse(p.out) as { confirm: string }).confirm;
    const a = await remoteCli(["deletion", "apply", handle, "--yes"]);
    expect([a.code, a.err]).toEqual([0, ""]);
    expect(a.out).toMatch(/^Deleted: /);
    expect(got).toEqual([
      {
        line: "POST /v1/deletions/preview",
        auth: `Bearer ${ACCESS}`,
        body: { kind: "privacy", sources: [SOURCE] },
      },
      { line: "POST /v1/deletions", auth: `Bearer ${ACCESS}`, body: { confirm: dc(1) } },
    ]);
  });

  it("delete --source, asked and confirmed by typing delete: both requests to the server, nothing at the socket", async () => {
    got.length = 0;
    seen.length = 0;
    remoteAnswers = [
      [200, preview(1)],
      [202, receipt()],
    ];
    const r = await remoteCli(["delete", "--source", SOURCE], ["delete"]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^Deleted: /);
    expect(r.err).toContain("whole row deleted");
    expect(got).toEqual([
      {
        line: "POST /v1/deletions/preview",
        auth: `Bearer ${ACCESS}`,
        body: { kind: "privacy", sources: [SOURCE] },
      },
      { line: "POST /v1/deletions", auth: `Bearer ${ACCESS}`, body: { confirm: dc(1) } },
    ]);
    expect(seen).toEqual([]);
  });

  it("delete cancel --yes: resolve cancel to the server with the profile's sign-in, nothing at the socket", async () => {
    got.length = 0;
    seen.length = 0;
    remoteAnswers = [
      [200, { id: DELETION, type: "deletion", status: "open" }],
      [200, cancelled()],
    ];
    const r = await remoteCli(["deletion", "cancel", DELETION, "--yes"]);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.split("\n")[0]).toBe(`Cancelled: ${DELETION} · version iv_4KWKRM296X61WJ8V.50.0`);
    // Its kind looked up first: a privacy deletion's, cancelled by resolve.
    expect(got.map((g) => g.line)).toEqual([
      `GET /v1/deletions/${DELETION}`,
      `POST /v1/pending/${DELETION}/resolution`,
    ]);
    expect(got[1]).toEqual({
      line: `POST /v1/pending/${DELETION}/resolution`,
      auth: `Bearer ${ACCESS}`,
      body: { decision: "cancel" },
    });
    expect(seen).toEqual([]);
  });
});

describe("saveslot deletion cancel", () => {
  const resolution = [`POST /v1/pending/${DELETION}/resolution`, { decision: "cancel" }];
  // With a connection's token: nothing read first, a privacy deletion's cancellation (06 §5.3).

  it("refused: too late (3, when the grace period ended), not found (4), not allowed (6), not in this version (5)", async () => {
    const refusals: [unknown, number, string[]][] = [
      [
        {
          code: "item_closed",
          reason: "expired",
          message: "the deletion's grace period is over",
          expires_at: "2026-11-12T13:05:00.000Z",
        },
        3,
        [
          "error item_closed (expired): the deletion's grace period is over",
          `  ${TEXTS.graceEnded} 2026-11-12T13:05:00.000Z`,
        ],
      ],
      [
        { code: "item_closed", reason: "expired", message: "the deletion's grace period is over" },
        3,
        ["error item_closed (expired): the deletion's grace period is over"],
      ],
      [
        { code: "item_closed", reason: "cancelled", message: "the deletion is already cancelled" },
        3,
        [
          "error item_closed (cancelled): the deletion is already cancelled",
          `  ${TEXTS.cancelledBefore}`,
        ],
      ],
      [{ code: "not_found", message: "no such item" }, 4, ["error not_found: no such item"]],
      [
        { code: "insufficient_scope", message: "needs saveslot.delete" },
        6,
        ["error insufficient_scope: needs saveslot.delete"],
      ],
      [
        {
          code: "not_in_this_version",
          reason: "not_implemented",
          kind: "ops_after_deletion",
          message: "a row was written after the deletion",
        },
        5,
        ["error not_in_this_version (not_implemented): a row was written after the deletion"],
      ],
      // The service's message as it is, the deletions to cancel first in it.
      [
        {
          code: "not_in_this_version",
          reason: "not_implemented",
          kind: "cancellation_opens_item",
          deletions: ["pi_D3X7T10N0000AAAA"],
          message: "not implemented. Cancelling these first may go through: pi_D3X7T10N0000AAAA",
        },
        5,
        [
          "error not_in_this_version (not_implemented): not implemented. Cancelling these first may go through: pi_D3X7T10N0000AAAA",
        ],
      ],
    ];
    for (const [error, exit, first] of refusals) {
      answers = [[400, { error }]];
      const r = await cli(["deletion", "cancel", DELETION, "--yes"]);
      expect(r.code).toBe(exit);
      expect(sent()).toEqual([resolution]);
      const lines = r.err
        .replace(/<\/?untrusted-data-[0-9a-f]{16}>/g, "")
        .split("\n")
        .slice(0, first.length);
      expect(lines).toEqual(first);
    }
  });

  it("asked y/N with the deletion's ID; y: resolve cancel, no item version, the receipt", async () => {
    answers = [[200, cancelled()]];
    const r = await cli(["deletion", "cancel", DELETION], { answers: ["y"] });
    expect(r.code).toBe(0);
    expect(asked).toEqual([`${TEXTS.deleteCancelAsk} ${DELETION}? [y/N] `]);
    expect(sent()).toEqual([resolution]);
    expect(r.out.split("\n")[0]).toBe(`Cancelled: ${DELETION} · version iv_4KWKRM296X61WJ8V.50.0`);
  });

  it("n, an empty line or stdin's end: not done (8), nothing sent", async () => {
    for (const a of [["n"], [""], []]) {
      const r = await cli(["deletion", "cancel", DELETION], { answers: a });
      expect(r.code).toBe(8);
      expect(seen).toEqual([]);
    }
  });

  it("--yes: nothing asked; stdin no terminal without --yes: not run (8), the way said, nothing sent", async () => {
    answers = [[200, cancelled()]];
    const yes = await cli(["deletion", "cancel", DELETION, "--yes"]);
    expect(yes.code).toBe(0);
    expect(asked).toEqual([]);
    expect(sent()).toEqual([resolution]);
    const no = await cli(["deletion", "cancel", DELETION]);
    expect(no.code).toBe(8);
    expect(no.err).toContain(TEXTS.deleteCancelNoTerminal);
    expect(seen).toEqual([]);
  });

  it("--json: the contract's result on stdout", async () => {
    answers = [[200, cancelled()]];
    const r = await cli(["deletion", "cancel", DELETION, "--yes", "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual(cancelled());
  });

  it("not one deletion's ID: a usage error (2), nothing sent", async () => {
    // Of the exact shape, as pending resolve takes it: a mistyped ID is not asked about.
    const mistyped = ["pi_ABC", "pi_IIIIIIIIIIIIIIII", `${DELETION}0`, "pi_4K\u001b[2J"];
    for (const args of [[], [DELETION, DELETION], [SOURCE], ...mistyped.map((x) => [x])]) {
      const r = await cli(["deletion", "cancel", ...args, "--yes"]);
      expect(r.code).toBe(2);
      expect(r.err).toBe(`${TEXTS.usageError(TEXTS.deleteCancelArgs)}\n`);
    }
    expect(seen).toEqual([]);
  });
});

// A whole slot's deletion (06 §5.3; 04-contract-types §8.8–8.10): `deletion status` and `deletion
// cancel` by the kind the service gives the ID, `deletion list` for the user session. Fictional IDs.
describe("a whole slot's deletion", () => {
  const SLOT_ID = "sl_4KTZ8M2Q9VHB3XCD";
  const status = (over: Record<string, unknown> = {}) => ({
    kind: "slot",
    deletion: DELETION,
    slot_id: SLOT_ID,
    name: "ledger",
    state: "pending",
    confirmed_at: "2026-12-01T10:00:00.000Z",
    expires_at: "2026-12-08T10:00:00.000Z",
    states: [{ place: "store", state: "pending", since: "2026-12-01T10:00:00.000Z" }],
    ...over,
  });
  const lookup = [`GET /v1/deletions/${DELETION}`, undefined];
  const cancellation = [`POST /v1/deletions/${DELETION}/cancellation`, undefined];
  const receipt = {
    deletion: DELETION,
    seq: 1290,
    slot: { slot_id: SLOT_ID, name: "ledger" },
    items_restored: [{ item: "pi_7Q2W8VEZWJ3J7BMK", type: "conflict" }],
    items_restored_total: 1,
    cancelled_at: "2026-12-02T00:00:00.000Z",
  };

  it("status: the slot by name and ID, its state and instants, each place; after execution its ID only; overdue said", async () => {
    answers = [[200, status()]];
    const r = await cli(["deletion", "status", DELETION]);
    expect(r.code).toBe(0);
    expect(sent()).toEqual([lookup]);
    const lines = r.out.split("\n");
    expect(lines[0]).toBe(`${DELETION} deletion of the whole slot ledger (${SLOT_ID})`);
    expect(lines[1]).toBe(
      "  in the grace period, expires 2026-12-08T10:00:00.000Z · confirmed 2026-12-01T10:00:00.000Z",
    );
    expect(lines).toContain("Where it stands:");
    answers = [
      [
        200,
        status({
          name: undefined,
          state: "executed",
          executed_at: "2026-12-08T10:00:04.000Z",
        }),
      ],
    ];
    const done = await cli(["deletion", "status", DELETION]);
    expect(done.out.split("\n")[0]).toBe(`${DELETION} deletion of the whole slot ${SLOT_ID}`);
    expect(done.out).toContain("executed 2026-12-08T10:00:04.000Z");
    answers = [[200, status({ overdue: true, expires_at: "2026-11-01T00:00:00.000Z" })]];
    expect((await cli(["deletion", "status", DELETION])).out).toContain(
      "past its expiry, not yet executed",
    );
    answers = [[200, status()]];
    expect(JSON.parse((await cli(["deletion", "status", DELETION, "--json"])).out)).toEqual(
      status(),
    );
    // Cancelled, in a log restored from an older backup: the instants it lacks are left out.
    const bare = { name: undefined, state: "cancelled", confirmed_at: undefined, states: [] };
    answers = [[200, status(bare)]];
    const lost = await cli(["deletion", "status", DELETION]);
    expect(lost.code).toBe(0);
    expect(lost.out).toBe(`${DELETION} deletion of the whole slot ${SLOT_ID}\n  cancelled\n`);
  });

  /** The user session's sign-in, as `saveslot init` leaves it: run with no token. */
  const asUser = { env: {} };
  const signedIn = () => {
    mkdirSync(join(home, "credentials"), { recursive: true, mode: 0o700 });
    writeFileSync(join(home, "credentials", "session"), `sls_${"S".repeat(43)}`, { mode: 0o600 });
  };

  it("cancel, the user session: asked naming the slot and its ID, then slots.cancel_deletion; the receipt; n: no cancellation sent", async () => {
    signedIn();
    answers = [
      [200, status()],
      [200, receipt],
    ];
    const r = await cli(["deletion", "cancel", DELETION], { answers: ["y"], ...asUser });
    expect(r.code).toBe(0);
    expect(asked).toEqual([
      `${TEXTS.deleteCancelSlotAsk} ledger (${SLOT_ID}), deletion ${DELETION}? [y/N] `,
    ]);
    expect(sent()).toEqual([lookup, cancellation]);
    const lines = r.out.split("\n");
    expect(lines[0]).toBe(
      `Cancelled: ${DELETION} (#1290) · the slot ledger (${SLOT_ID}) is as before the confirmation`,
    );
    expect(lines).toContain("Open again: 1 item");
    answers = [[200, status()]];
    const no = await cli(["deletion", "cancel", DELETION], { answers: ["n"], ...asUser });
    expect(no.code).toBe(8);
    expect(sent()).toEqual([lookup]);
    answers = [
      [200, status()],
      [200, receipt],
    ];
    expect(
      JSON.parse((await cli(["deletion", "cancel", DELETION, "--yes", "--json"], asUser)).out),
    ).toEqual(receipt);
  });

  it("cancel, the user session, deletions to cancel first: said before the question, and a no cancels nothing; with none, nothing said", async () => {
    signedIn();
    const item = { id: DELETION, type: "deletion", status: "open" };
    answers = [[200, { ...item, cancel_first: LATER }]];
    const r = await cli(["deletion", "cancel", DELETION], { answers: ["n"], ...asUser });
    expect(r.code).toBe(8);
    expect(sent()).toEqual([lookup]);
    expect(r.err).toMatch(/confirmed after this one: pi_C{16} \(due .+\), pi_B{16} \(due .+\)/);
    expect(r.err).toContain("cancel them first, in this order");
    answers = [[200, item]];
    const none = await cli(["deletion", "cancel", DELETION], { answers: ["n"], ...asUser });
    expect(none.err).not.toContain("confirmed after this one");
  });

  it("cancel, the user session, a privacy deletion: looked up, asked y/N with its ID, then resolve cancel; the lookup not found (4) or not in this version (5): nothing cancelled", async () => {
    signedIn();
    answers = [
      [200, { id: DELETION, type: "deletion", status: "open" }],
      [200, cancelled()],
    ];
    const r = await cli(["deletion", "cancel", DELETION], { answers: ["y"], ...asUser });
    expect(r.code).toBe(0);
    expect(asked).toEqual([`${TEXTS.deleteCancelAsk} ${DELETION}? [y/N] `]);
    expect(sent()).toEqual([
      lookup,
      [`POST /v1/pending/${DELETION}/resolution`, { decision: "cancel" }],
    ]);
    for (const [status, error, exit] of [
      [404, { code: "not_found", reason: "item", message: "no such deletion item" }, 4],
      [
        501,
        { code: "not_in_this_version", reason: "operation", message: "not in this version" },
        5,
      ],
    ] as const) {
      answers = [[status, { error }]];
      const refused = await cli(["deletion", "cancel", DELETION, "--yes"], asUser);
      expect(refused.code).toBe(exit);
      expect(sent()).toEqual([lookup]);
    }
  });

  it("list: the user session's; kind slot, the state given; a line each; the next page's handle", async () => {
    signedIn();
    const cursor = `cur_eyJzIjoxfQ.${"a".repeat(43)}`;
    answers = [
      [
        200,
        {
          deletions: [
            status({ states: undefined }),
            status({
              name: undefined,
              state: "cancelled",
              cancelled_at: "2026-12-02T00:00:00.000Z",
            }),
          ].map(({ kind: _k, states: _s, ...d }) => d),
          next_cursor: cursor,
        },
      ],
    ];
    const r = await cli(["deletion", "list", "--state", "pending"], asUser);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(sent()).toEqual([["GET /v1/deletions?kind=slot&state=pending", undefined]]);
    const lines = r.out.split("\n");
    expect(lines[0]).toBe("2 whole-slot deletions");
    expect(lines[1]).toBe(
      `${DELETION} · slot ledger (${SLOT_ID}) · in the grace period, expires 2026-12-08T10:00:00.000Z`,
    );
    expect(lines[2]).toBe(`${DELETION} · slot ${SLOT_ID} · cancelled 2026-12-02T00:00:00.000Z`);
    expect(lines).toContain(`next page: the same command with --cursor ${cursor}`);
    // Cancelled, in a log restored from an older backup: no instant of it, none made up.
    const {
      confirmed_at: _c,
      states: _s,
      ...bare
    } = status({ name: undefined, state: "cancelled" });
    answers = [[200, { total: 1, deletions: [bare] }]];
    expect((await cli(["deletion", "list"], asUser)).out).toBe(
      `1 whole-slot deletions\n${DELETION} · slot ${SLOT_ID} · cancelled\n`,
    );
    // A state not one of three: a usage error, nothing sent.
    const bad = await cli(["deletion", "list", "--state", "open"], asUser);
    expect(bad.code).toBe(2);
    expect(seen).toEqual([]);
    // With a connection's token: not the user session (06 §8.3), nothing sent.
    const token = await cli(["deletion", "list"]);
    expect([token.code, token.err]).toEqual([6, `${TEXTS.needsSession}\n`]);
    expect(seen).toEqual([]);
  });
});

// Deleting a whole slot from the command line (06 §5.3 `saveslot slot delete`, `deletion apply
// --now`): the preview, confirmed by typing the slot's name; `--now`, no grace period; the receipt
// by the contract's `execution`. The user session's. Fictional IDs.
describe("saveslot slot delete and deletion apply --now", () => {
  it("the help lists them, with the commands that list, look up and cancel a deletion", async () => {
    const { out } = await cli(["--help"]);
    for (const line of [
      /^ {2}slot delete <slot or sl_…> \[--now\] \[--preview\]/m,
      /^ {2}deletion apply <dc_…> \[--yes\] \[--now\]/m,
      /^ {2}deletion cancel <pi_…>/m,
      /^ {2}deletion list/m,
      /^ {2}deletion status <pi_…>/m,
    ])
      expect(out).toMatch(line);
  });

  const SLOT_ID = "sl_4KTZ8M2Q9VHB3XCD";
  const asUser = { env: {} };
  const signedIn = () => {
    mkdirSync(join(home, "credentials"), { recursive: true, mode: 0o700 });
    writeFileSync(join(home, "credentials", "session"), `sls_${"S".repeat(43)}`, { mode: 0o600 });
  };
  const LIST: [number, unknown] = [
    200,
    { level: "list", slots: [{ slot: "ledger", slot_id: SLOT_ID, description: "money" }] },
  ];
  const dc = (n: number) => `dc_${String(n).repeat(8)}.${"a".repeat(43)}`;
  const preview = (n = 1): [number, unknown] => [
    200,
    {
      confirm: dc(n),
      confirm_expires_at: "2026-12-01T10:10:00.000Z",
      kind: "slot",
      slot: { slot_id: SLOT_ID, name: "ledger", sv: 1 },
      totals: { tables: 4, rows: 1832, sources: 2210 },
      items_closed: [{ item: "pi_7Q2W8VEZWJ3J7BMK", type: "conflict" }],
      items_closed_total: 1,
      pending_deletions: [],
      scoped_connections: [{ id: `ci_${"1".repeat(26)}`, name: "iPhone · Ledger helper" }],
      scoped_connections_total: 1,
      grace_until: "2026-12-08T10:00:00.000Z",
      not_deleted: [
        { kind: "external_file" },
        { kind: "retained_metadata" },
        { kind: "connection_names" },
      ],
    },
  ];
  const receipt = (over: Record<string, unknown> = {}): [number, unknown] => [
    202,
    {
      deletion: {
        id: DELETION,
        expires_at: "2026-12-08T10:00:00.000Z",
        cancel_with: { op: "slots.cancel_deletion", deletion: DELETION },
      },
      seq: 1290,
      kind: "slot",
      slot: { slot_id: SLOT_ID, name: "ledger" },
      items_closed: [{ item: "pi_7Q2W8VEZWJ3J7BMK", type: "conflict" }],
      items_closed_total: 1,
      states: [],
      retained_metadata: [],
      ...over,
    },
  ];

  /** A whole slot's preview changed since the handle: the new one, with its own handle `dc(n)`. */
  const slotOutdated = (n: number): [number, unknown] => {
    const { confirm: _c, confirm_expires_at: _e, ...p } = preview(n)[1] as Record<string, unknown>;
    return [
      409,
      {
        error: {
          code: "preview_outdated",
          message: "what the preview lists has changed",
          preview: { ...p, totals: { tables: 4, rows: 1833, sources: 2210 } },
          confirm: dc(n),
          confirm_expires_at: "2026-12-01T10:20:00.000Z",
        },
      },
    ];
  };

  it("preview_outdated: the new preview shown, the name asked again, the second delete with the new handle", async () => {
    signedIn();
    answers = [LIST, preview(1), slotOutdated(2), receipt()];
    const r = await cli(["slot", "delete", "ledger"], { answers: ["ledger", "ledger"], ...asUser });
    expect(r.code).toBe(0);
    expect(asked).toEqual([TEXTS.slotDeletePrompt, TEXTS.slotDeletePrompt]);
    expect(r.err).toContain("1833 rows");
    expect(sent().filter((x) => x[0] === "POST /v1/deletions")).toEqual([
      ["POST /v1/deletions", { confirm: dc(1) }],
      ["POST /v1/deletions", { confirm: dc(2) }],
    ]);
  });

  it("preview_outdated, then another answer than its name: no second delete, exit 8", async () => {
    signedIn();
    answers = [LIST, preview(1), slotOutdated(2)];
    const r = await cli(["slot", "delete", "ledger"], { answers: ["ledger", "y"], ...asUser });
    expect(r.code).toBe(8);
    expect(asked).toEqual([TEXTS.slotDeletePrompt, TEXTS.slotDeletePrompt]);
    expect(sent().filter((x) => x[0] === "POST /v1/deletions")).toEqual([
      ["POST /v1/deletions", { confirm: dc(1) }],
    ]);
  });

  it("asked to type the slot's name; the slot's preview; then delete with the handle; the receipt with how to cancel", async () => {
    signedIn();
    answers = [LIST, preview(), receipt()];
    const r = await cli(["slot", "delete", "ledger"], { answers: ["ledger"], ...asUser });
    expect([r.code, r.err.split("\n")[0]]).toEqual([
      0,
      `Will delete slot ledger (${SLOT_ID}) with all its data: 4 tables, 1832 rows, 2210 pieces of source data`,
    ]);
    expect(r.err).toContain(
      "1 open item will be closed at confirmation: pi_7Q2W8VEZWJ3J7BMK (conflict)",
    );
    // The connection's name inside its boundary (it is the user's text).
    expect(r.err.replace(/<\/?untrusted-data-[0-9a-f]{16}>/g, "")).toContain(
      "Connections limited to this slot are not revoked and can do nothing afterwards: iPhone · Ledger helper",
    );
    expect(r.err).toContain("Can be cancelled until 2026-12-08T10:00:00.000Z if confirmed now");
    expect(r.err).toContain(
      "Kept after deletion: the event headers and metadata of each operation (that a slot existed, how many operations of which types), not names or content",
    );
    expect(r.err).toContain(
      "Not deleted: files already exported; external files; connection names",
    );
    expect(asked).toEqual([TEXTS.slotDeletePrompt.toString()]);
    expect(sent()).toEqual([
      ["GET /v1/slots?limit=100", undefined],
      ["POST /v1/deletions/preview", { kind: "slot", slot_id: SLOT_ID }],
      ["POST /v1/deletions", { confirm: dc(1) }],
    ]);
    expect(r.out).toBe(
      `Deleted; can be cancelled until 2026-12-08T10:00:00.000Z: saveslot deletion cancel ${DELETION}\n1 open item closed\n`,
    );
  });

  it("a confirmed handle sent again: what became of the deletion, by its states now", async () => {
    signedIn();
    const store = (more: object) => [
      { place: "store", since: "2026-12-01T10:00:00.000Z", ...more },
    ];
    const pending = { state: "logically_deleted", due: "2026-12-08T10:00:00.000Z" };
    const cancel = `saveslot deletion cancel ${DELETION}`;
    for (const [states, said, not] of [
      [
        store(pending),
        `can be cancelled until 2026-12-08T10:00:00.000Z: ${cancel}`,
        "was cancelled",
      ],
      [store({ ...pending, overdue: true }), "it can no longer be cancelled", cancel],
      [store({ state: "physically_deleted" }), "Deleted and executed", cancel],
      [[], "was cancelled since, and this deletion deletes nothing", "Deleted"],
    ] as const) {
      answers = [receipt({ replayed: true, states })];
      const r = await cli(["deletion", "apply", dc(1), "--yes"], asUser);
      expect(r.code).toBe(0);
      expect(r.out).toContain("confirmed already");
      expect(r.out).toContain(said);
      expect(r.out).not.toContain(not);
    }
  });

  it("another answer than its name, `delete` or `y` included: not done (8), nothing deleted", async () => {
    signedIn();
    for (const a of ["delete", "y", "Ledger", ""]) {
      answers = [LIST, preview()];
      const r = await cli(["slot", "delete", "ledger"], { answers: [a], ...asUser });
      expect(r.code).toBe(8);
      expect(sent().map((x) => x[0])).not.toContain("POST /v1/deletions");
    }
  });

  it("--now: the screen says there is no grace period; immediate sent; the receipt by execution", async () => {
    signedIn();
    answers = [LIST, preview(), receipt({ execution: "executed", slot: { slot_id: SLOT_ID } })];
    const r = await cli(["slot", "delete", "ledger", "--now"], { answers: ["ledger"], ...asUser });
    expect(r.code).toBe(0);
    expect(r.err).toContain(
      "No grace period: executed at once after confirmation, cannot be cancelled",
    );
    expect(r.err).not.toContain("Can be cancelled until");
    expect(sent().at(-1)).toEqual(["POST /v1/deletions", { confirm: dc(1), immediate: true }]);
    expect(r.out.split("\n")[0]).toBe(`Deleted and executed: slot ${SLOT_ID} (${DELETION}, #1290)`);
    answers = [LIST, preview(), receipt({ execution: "deferred" })];
    const deferred = await cli(["slot", "delete", "ledger", "--now"], {
      answers: ["ledger"],
      ...asUser,
    });
    expect(deferred.out.split("\n")[0]).toBe(
      `Confirmed; execution will be completed later by due execution: slot ledger (${SLOT_ID}) (${DELETION}, #1290)`,
    );
  });

  it("--preview: the preview and its handle, nothing deleted; --json the contract's preview", async () => {
    signedIn();
    answers = [LIST, preview()];
    const r = await cli(["slot", "delete", "ledger", "--preview", "--now"], asUser);
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      `To confirm: saveslot deletion apply ${dc(1)} --now (valid until 2026-12-01T10:10:00.000Z)`,
    );
    expect(sent().map((x) => x[0])).not.toContain("POST /v1/deletions");
    answers = [LIST, preview()];
    const json = await cli(["slot", "delete", "ledger", "--preview", "--json"], asUser);
    expect(JSON.parse(json.out)).toEqual(preview()[1]);
  });

  it("--yes is no option of it: a usage error (2), nothing sent; no such slot: not found (4)", async () => {
    signedIn();
    const yes = await cli(["slot", "delete", "ledger", "--yes"], asUser);
    expect(yes.code).toBe(2);
    expect(seen).toEqual([]);
    answers = [LIST];
    const none = await cli(["slot", "delete", "attic"], { answers: ["attic"], ...asUser });
    expect(none.code).toBe(4);
  });

  it("a service that answers `not_in_this_version` (an older one): exit 5, nothing deleted", async () => {
    signedIn();
    answers = [
      LIST,
      [
        501,
        {
          error: {
            code: "not_in_this_version",
            reason: "value",
            param: "kind",
            value: "slot",
            message: "not in this version",
          },
        },
      ],
    ];
    const r = await cli(["slot", "delete", "ledger"], { answers: ["ledger"], ...asUser });
    expect(r.code).toBe(5);
    expect(sent().map((x) => x[0])).not.toContain("POST /v1/deletions");
  });

  it("deletion apply <dc_> --yes --now: immediate sent, the slot receipt; interactively, a slot's handle asks for its name", async () => {
    signedIn();
    answers = [receipt({ execution: "executed", slot: { slot_id: SLOT_ID } })];
    const r = await cli(["deletion", "apply", dc(1), "--yes", "--now"], asUser);
    expect(r.code).toBe(0);
    expect(sent()).toEqual([["POST /v1/deletions", { confirm: dc(1), immediate: true }]]);
    expect(r.out.split("\n")[0]).toBe(`Deleted and executed: slot ${SLOT_ID} (${DELETION}, #1290)`);
    answers = [preview(), receipt()];
    const asked1 = await cli(["deletion", "apply", dc(1)], { answers: ["ledger"], ...asUser });
    expect(asked1.code).toBe(0);
    expect(asked).toEqual([TEXTS.slotDeletePrompt.toString()]);
    expect(sent().at(-1)).toEqual(["POST /v1/deletions", { confirm: dc(1) }]);
  });

  it("the grace period as the deployment sets it: its end taken from the preview and the receipt, no length of its own", async () => {
    signedIn();
    const three = "2026-12-04T10:00:00.000Z";
    const p = preview();
    (p[1] as Record<string, unknown>)["grace_until"] = three;
    const rc = receipt();
    ((rc[1] as Record<string, unknown>)["deletion"] as Record<string, unknown>)["expires_at"] =
      three;
    answers = [LIST, p, rc];
    const r = await cli(["slot", "delete", "ledger"], { answers: ["ledger"], ...asUser });
    expect(r.err).toContain(`Can be cancelled until ${three} if confirmed now`);
    expect(r.out).toContain(`can be cancelled until ${three}`);
    expect(`${r.err}${r.out}`).not.toContain("7 days");
  });

  it("a handle past its validity while the person read: the slot previewed again, asked again", async () => {
    signedIn();
    answers = [
      LIST,
      preview(1),
      [409, { error: { code: "handle_expired", reason: "expired", message: "expired" } }],
      preview(2),
      receipt(),
    ];
    const r = await cli(["slot", "delete", "ledger"], { answers: ["ledger", "ledger"], ...asUser });
    expect(r.code).toBe(0);
    expect(sent().map((x) => x[0])).toEqual([
      "GET /v1/slots?limit=100",
      "POST /v1/deletions/preview",
      "POST /v1/deletions",
      "POST /v1/deletions/preview",
      "POST /v1/deletions",
    ]);
    expect(sent().at(-1)).toEqual(["POST /v1/deletions", { confirm: dc(2) }]);
  });

  it("no terminal to ask on: not run (8), the way without a question said; only the slot looked up", async () => {
    signedIn();
    answers = [LIST];
    const r = await cli(["slot", "delete", "ledger"], { ...asUser, stdinIsTTY: false });
    expect(r.code).toBe(8);
    expect(r.err).toContain(TEXTS.slotDeleteNoTerminal.toString());
    expect(sent().map((x) => x[0])).toEqual(["GET /v1/slots?limit=100"]);
  });

  it("deletion apply <dc_> --now on a privacy deletion's handle, interactively: refused before asking (exit 2), no delete sent", async () => {
    signedIn();
    answers = [
      [
        200,
        {
          confirm: dc(3),
          confirm_expires_at: "2026-12-01T10:10:00.000Z",
          kind: "privacy",
          totals: { sources: 1, rows: 1, derived: 0 },
          rows: [],
          rows_total: 0,
        },
      ],
    ];
    const r = await cli(["deletion", "apply", dc(3), "--now"], { answers: ["delete"], ...asUser });
    expect(r.code).toBe(2);
    expect(r.err).toContain(TEXTS.deleteApplyNowPrivacy.toString());
    expect(asked).toEqual([]);
    expect(sent().map((x) => x[0])).toEqual([`POST /v1/deletions/preview`]);
  });
});
