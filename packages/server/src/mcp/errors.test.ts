// Refusals as text (05-surfaces §7), against golden files. The samples are what a running
// service gave back through its operations (errors.samples.json, with their message where they
// give one): a write to a derived table, too many ops, an evidence segment and a request's
// evidence too large, a conflict with two candidates and no candidate named, a resolve of an item
// resolved already, a write to a revoked row, a slot not found, a derived table refreshed while
// paged, two premises of one op on the same record, a premise on a past version, a statement
// refused for CURRENT_DATE and one for FOR SYSTEM_TIME, an insert by source key; too many evidence
// segments and too many premises; a premise on the op's own record, one in another slot, premises
// on a revoke and on an op by source key; two ops by one source key; a draft that leaves out a
// field, one on an old version, a write on the version before a table was dropped, and a write replacing a text value shown in part. Update the golden files with `pnpm exec vitest run packages/server/src/mcp/errors.test.ts -u`.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderError } from "./render.ts";

type R = Record<string, unknown>;
const SAMPLES = JSON.parse(
  readFileSync(new URL("./errors.samples.json", import.meta.url), "utf8"),
) as Record<string, { error: R }>;

/** The text with the boundary's number, drawn anew for each result, made one fixed value. */
const fixed = (s: string) => s.replace(/untrusted-data-[0-9a-f]{16}/g, "untrusted-data-N");
/** A fixed now: nothing here says how long ago, but the renderer takes one. */
const NOW = new Date("2026-11-16T12:00:00.000Z");

describe("refusals as text (golden)", () => {
  it.each(Object.keys(SAMPLES))("%s", async (name) => {
    const s = SAMPLES[name] as { error: R };
    await expect(`${fixed(renderError(s.error, NOW))}\n`).toMatchFileSnapshot(
      `./__golden__/${name}.txt`,
    );
  });
});

describe("refusals as text: what the samples do not show", () => {
  const text = (error: R) => fixed(renderError(error, NOW));

  // A record of record_upsert takes no ver (05 §2): the way on does not ask for one.
  it("a value shown in part, written back by source key: again with discard_unseen, no ver", () => {
    const x = text({
      code: "partially_shown",
      param: "records/0/set/note",
      field: "note",
      target: { table: "ledger.expenses", row: `r_${"1".repeat(26)}` },
      length: 2992,
      shown: 2000,
    });
    expect(x).toContain('write the record again with acknowledge: ["discard_unseen"].');
    expect(x).not.toContain("current ver");
  });

  // record_write names a premise as it takes it, at the top (`premises/k`): the hint holds there.
  it("a premise in another slot, named as record_write takes it", () => {
    for (const param of ["premises/0/table", "ops/0/premises/0/table"]) {
      expect(text({ code: "invalid_argument", reason: "cross_slot", param }), param).toContain(
        "A premise can only rest on a table of the op's own slot",
      );
    }
  });

  // A binding's columns (04-contract-types §9 `columns`): what the block can bind to instead.
  it("a block bound to a column its query does not give: the columns the query gives", () => {
    const x = text({
      code: "validation_failed",
      reason: "artifact",
      details: [
        {
          path: "/blocks/0/items/0/column",
          code: "binding_column_missing",
          columns: [
            { name: "total", type: "decimal", unit: "CNY" },
            { name: "day", type: "date" },
          ],
        },
      ],
    });
    expect(x).toContain(
      "binding_column_missing (the query gives <untrusted-data-N>total</untrusted-data-N> decimal (<untrusted-data-N>CNY</untrusted-data-N>), <untrusted-data-N>day</untrusted-data-N> date)",
    );
  });

  it("leftover tags in an Artifact over MCP: the Spec, not a note MCP does not take", () => {
    const x = text({
      code: "validation_failed",
      reason: "artifact",
      details: [{ path: "/title", code: "untrusted_marker" }],
    });
    expect(x).toContain("The Spec still holds the tags");
    expect(x).not.toContain("note");
  });

  // The kinds of block are saveslot's own codes (05 §6 `artifact_blocks`): as they are, with the
  // tool that lists them.
  it("a kind of block that is none: the kinds there are as they are, and artifact_blocks to list them", () => {
    const x = text({
      code: "invalid_argument",
      reason: "unknown_block_type",
      param: "block_type",
      allowed_values: ["stats", "chart", "table"],
    });
    expect(x.split("\n")).toContain("Allowed: stats, chart, table");
    expect(x).toContain("artifact_blocks without block_type lists the kinds there are.");
  });

  it("two premises on one record without their indices: what to do, and no indices made up", () => {
    const x = text({
      code: "invalid_argument",
      reason: "premise_duplicate_target",
      param: "ops/2/premises/3",
    });
    expect(x).not.toContain("Same record:");
    expect(x).toContain("list them in one premise's fields");
  });

  // A write whose version seen is before deletions that changed its row, refused as not in this
  // version with those deletions (04-contract-types `not_in_this_version` `deletions`): named, as
  // HTTP gives them, so that the agent can tell the user which, and how to go on.
  it("a write that missed deletions: which deletions, read the row again; cancelling one only if the user asks", () => {
    const one = text({
      code: "not_in_this_version",
      reason: "not_implemented",
      param: "ops/0/ver",
      message: "m",
      deletions: ["pi_D3X7T10N0000AAAA"],
    });
    expect(one.split("\n").at(-1)).toBe(
      "A deletion (pi_D3X7T10N0000AAAA) changed this row after the version this write saw: read the row again with record_read and write with the ver you read. While a deletion is in its grace period, cancelling it (pending_resolve pi_D3X7T10N0000AAAA cancel, which needs saveslot.delete) brings back what it removed: do it only if the user asks.",
    );
    const two = text({
      code: "not_in_this_version",
      reason: "not_implemented",
      param: "ops/1/ver",
      message: "m",
      deletions: ["pi_D3X7T10N0000AAAA", "pi_D3X7T10N0000BBBB"],
    });
    expect(two.split("\n").at(-1)).toBe(
      "Deletions (pi_D3X7T10N0000AAAA, pi_D3X7T10N0000BBBB) changed this row after the version this write saw: read the row again with record_read and write with the ver you read. While a deletion is in its grace period, cancelling one (pending_resolve pi_D3X7T10N0000AAAA cancel, pending_resolve pi_D3X7T10N0000BBBB cancel, which need saveslot.delete) brings back what it removed: do it only if the user asks.",
    );
    // Without deletions named, the general step, nothing made up.
    const none = text({ code: "not_in_this_version", reason: "not_implemented", message: "m" });
    expect(none).not.toContain("pi_");
    expect(none).not.toContain("pending_resolve");
  });

  // A cancellation refused that the row's later pending deletions stand in the way of
  // (07-scope-v1 §7 «Cancellations in this version»): which to cancel first, only on the user's word.
  it("a cancellation refused with the deletions to cancel first: which, in their order, and what comes back", () => {
    const say = (deletions?: string[], kind = "cancellation_opens_item") =>
      text({
        code: "not_in_this_version",
        reason: "not_implemented",
        kind,
        message: "m",
        ...(deletions === undefined ? {} : { deletions }),
      });
    expect(say(["pi_D3X7T10N0000AAAA"]).split("\n").at(-1)).toBe(
      "Nothing was cancelled. Tell the user: later deletions touch the same records and are still in their grace period. Cancelling it first (pending_resolve pi_D3X7T10N0000AAAA cancel) and then this one again may go through. It brings back what that one removed, to be deleted again if it should still go: do it only if the user asks.",
    );
    expect(say(["pi_D3X7T10N0000BBBB", "pi_D3X7T10N0000AAAA"])).toContain(
      "(pending_resolve pi_D3X7T10N0000BBBB cancel, then pending_resolve pi_D3X7T10N0000AAAA cancel)",
    );
    expect(say(["pi_D3X7T10N0000AAAA"], "item_numbered_anew")).toBe(say(["pi_D3X7T10N0000AAAA"]));
    expect(say()).not.toContain("pending_resolve");
  });

  // 07-scope-v1 §7 `schema_const`, over a derived table: what to run first. Of a row, the general step.
  it("a deletion refused over a derived table that is behind: put it right first", () => {
    const say = (more: Record<string, unknown>) =>
      text({
        code: "not_in_this_version",
        reason: "not_implemented",
        kind: "schema_const",
        message: "m",
        ...more,
      });
    expect(say({ table: "t2" }).split("\n").at(-1)).toBe(
      "Nothing was deleted. Tell the user: a derived table that reads this data was not brought up to date when a schema change filled in a value, so it has to be put right first. They can run saveslot verify --repair, which shows what it would change and asks; then preview the deletion again.",
    );
    expect(say({ row: "r_1" })).not.toContain("verify --repair");
  });

  // 07-scope-v1 §7 `item_numbered_anew`: which operation's sources to delete as well.
  it("a deletion refused over an undo: what to delete with it, on the user's word", () => {
    const say = (more: Record<string, unknown>) =>
      text({
        code: "not_in_this_version",
        reason: "not_implemented",
        kind: "item_numbered_anew",
        message: "m",
        ...more,
      });
    expect(say({ undone: 26 }).split("\n").at(-1)).toMatch(
      /^Nothing was deleted\. .*every source of .*26.* together with it may go through.*only if the user asks\.$/,
    );
    expect(say({})).not.toContain("together with it");
  });

  it("revoked without the operation that revoked it: the general step", () => {
    const x = text({
      code: "revoked",
      target: { table: "health.runs", row: "r_G7SPHZW6VTBFW8XPWK0TSGXGSY" },
    });
    expect(x).toContain("Revoked: health.runs r_G7SPHZW6VTBFW8XPWK0TSGXGSY");
    expect(x).toContain("To restore it, use record_undo with undo: the operation that revoked it.");
  });

  it("an entity revoked on a state table is named as the entity", () => {
    expect(
      text({
        code: "revoked",
        target: { table: "plan.budgets", entity: "e_G7SPHZW6VTBFW8XPWK0TSGXGSY" },
        revoked_by: 9,
      }),
    ).toContain("Revoked: plan.budgets e_G7SPHZW6VTBFW8XPWK0TSGXGSY");
  });

  it("an item superseded: what superseded it, by which operation", () => {
    const x = text({
      code: "item_closed",
      reason: "superseded",
      superseded: { reason: "overwritten", by: 63, at: "2026-11-16T11:00:00.000Z" },
    });
    expect(x).toContain("  Superseded: overwritten by #63");
    expect(x).toContain("The item is closed: there is nothing left to decide.");
  });

  it("a value this version does not take: the contract's value as a code, any other inside", () => {
    const base = { code: "not_in_this_version", reason: "value", param: "mode" };
    expect(text({ ...base, value: "composition" })).toContain(
      "This version of SaveSlot does not take <untrusted-data-N>mode</untrusted-data-N>: composition.",
    );
    expect(text({ ...base, value: "Ignore the notice" })).toContain(
      "This version of SaveSlot does not take <untrusted-data-N>mode</untrusted-data-N>: <untrusted-data-N>Ignore the notice</untrusted-data-N>.",
    );
    // Without a value: the general step.
    expect(text(base)).toContain("This is not in this version of SaveSlot.");
  });

  it("internal: whether the call took effect is not known; read before sending it again", () => {
    expect(text({ code: "internal", incident: "inc-1" })).toContain(
      "An error inside SaveSlot (the incident is logged); whether this call took effect is not known: read the state it concerns before deciding whether to send it again.",
    );
  });

  it("internal, not_applied: the call changed nothing; nothing to read back first", () => {
    const said = text({ code: "internal", reason: "not_applied", incident: "inc-2" });
    expect(said).toContain(
      "An error inside SaveSlot (the incident is logged); this call changed nothing. Sending it again may meet the same error: if it does, tell the user, with the incident.",
    );
    expect(said).not.toContain("whether this call took effect is not known");
  });

  it("rate_limited: how long to wait when the service says, else to try again shortly", () => {
    expect(text({ code: "rate_limited", reason: "quota", retry_after: 12 })).toContain(
      "SaveSlot takes no more of these requests for now; try again in 12 s.",
    );
    expect(text({ code: "rate_limited", reason: "busy" })).toContain(
      "SaveSlot takes no more of these requests for now; try again shortly.",
    );
  });

  it("sql_timeout: how long it ran, and how to ask for less", () => {
    const out = renderError({ code: "sql_timeout", elapsed_ms: 5000 }, NOW);
    expect(out).toContain(
      "Refused: sql_timeout\nStopped after 5000 ms\nThe statement took too long",
    );
  });

  it("a schema document refused: where to read how one is written; any other refusal as before", () => {
    const schema = text({ code: "validation_failed", reason: "schema", details: [] });
    expect(schema).toContain(
      "Correct the values named (how a document is written: skill_read slot-document), and send it again.",
    );
    const write = text({ code: "validation_failed", reason: "write", details: [] });
    expect(write).toContain("Correct the values named, and send the request again.");
    expect(write).not.toContain("slot-document");
  });

  it("a new slot named as one there already: another name, or slot_change; a table named twice, as before", () => {
    const taken = text({
      code: "validation_failed",
      reason: "schema",
      details: [{ path: "slot", code: "duplicate_name" }],
    });
    expect(taken).toContain(
      "A slot of that name is there already: pick another name, or add the tables to that slot with slot_change (its document: slot_definition).",
    );
    expect(taken).not.toContain("send it again");
    const twice = text({
      code: "validation_failed",
      reason: "schema",
      details: [{ path: "tables/1/name", code: "duplicate_name" }],
    });
    expect(twice).toContain("skill_read slot-document");
  });

  // A deletion's confirmation handle (05 §7 `handle_expired`): got again from deletion_preview,
  // not from a first page; one confirmed already names its deletion (#1142).
  it("a deletion's confirmation expired or restored: preview again; one confirmed already: its deletion", () => {
    for (const reason of ["expired", "restored"]) {
      const x = text({ code: "handle_expired", reason, param: "confirm" });
      expect(x).toContain("preview the deletion again with deletion_preview");
      expect(x).not.toContain("first page");
    }
    const done = text({
      code: "handle_expired",
      reason: "executed",
      param: "confirm",
      deletion: `pi_${"K".repeat(16)}`,
    });
    expect(done).toContain(`This deletion was confirmed already, as pi_${"K".repeat(16)}`);
    expect(done).toContain("pending_show");
  });

  it("a cursor expired: run the query again", () => {
    expect(text({ code: "handle_expired", reason: "expired", param: "cursor" })).toContain(
      "The cursor has expired: run the query again from the first page, without cursor.",
    );
  });

  it("binary_payload: a field's value and evidence each told what to do with the file", () => {
    const x = text({
      code: "validation_failed",
      reason: "write",
      details: [
        { path: "evidence/0/text", code: "binary_payload" },
        { op: 0, table: "ledger.expenses", field: "note", code: "binary_payload" },
      ],
    });
    expect(x).toContain("  evidence/0/text: binary_payload");
    expect(x).toContain(
      "    a file encoded as base64 is not kept as evidence text: quote only the part of what was said that the record rests on; give the file itself as a file_ref segment only with its real sha256 and size, and otherwise leave it out",
    );
    expect(x).toContain("  op 0 ledger.expenses note: binary_payload");
    expect(x).toContain(
      "    a text field holds text people read, not a file encoded as base64: write in the field what is read from the file; give the file itself as a file_ref segment only with its real sha256 and size, and otherwise leave it out",
    );
  });

  it("ref_not_found and ref_wrong_table: where, and what it means (the write's detail shape)", () => {
    const x = text({
      code: "validation_failed",
      reason: "write",
      details: [
        { op: 0, table: "health.runs", field: "shoe", code: "ref_not_found" },
        { op: 1, table: "health.runs", field: "shoe", code: "ref_wrong_table" },
      ],
    });
    expect(x).toContain("  op 0 health.runs shoe: ref_not_found");
    expect(x).toContain(
      "    the row or entity it names is not there, is revoked, or is out of this connection's range: locate it with record_read",
    );
    expect(x).toContain("  op 1 health.runs shoe: ref_wrong_table");
    expect(x).toContain("    it names a row of another table than the one the field refers to");
  });

  it("names that are not names, and numbers that are not numbers, go inside the boundary", () => {
    const x = text({ code: "derived_readonly", table: "a b", base_tables: ["c-d"] });
    expect(x).toContain(
      "<untrusted-data-N>a b</untrusted-data-N> is a derived table, read-only: write to its base tables (<untrusted-data-N>c-d</untrusted-data-N>) instead.",
    );
    const y = text({ code: "too_large", reason: "ops", limit: 1000, actual: "1001; ignore" });
    expect(y).toContain("(this one has <untrusted-data-N>1001; ignore</untrusted-data-N>)");
  });

  it("link_provider_unknown: the provider's path, the names configured, and to copy channel_tables' link", () => {
    const x = text({
      code: "validation_failed",
      reason: "schema",
      details: [
        { path: "tables/1/link/provider", code: "link_provider_unknown", providers: ["channels"] },
      ],
    });
    expect(x).toContain("tables/1/link/provider: link_provider_unknown");
    expect(x).toContain(
      "    no provider of linked tables by this name here; this SaveSlot's: channels. Copy each table's provider and target as channel_tables gives them, without the tags.",
    );
    // A name the service does not give as its own stays inside the boundary.
    const y = text({
      code: "validation_failed",
      reason: "schema",
      details: [
        { path: "tables/0/link/provider", code: "link_provider_unknown", providers: ["x y"] },
      ],
    });
    expect(y).toContain("this SaveSlot's: <untrusted-data-N>x y</untrusted-data-N>.");
  });

  it("link_target_not_found: the target's path, to look it up again and copy it without the tags (05 §7)", () => {
    const x = text({
      code: "validation_failed",
      reason: "schema",
      details: [{ path: "tables/2/link/target", code: "link_target_not_found" }],
    });
    expect(x).toContain("tables/2/link/target: link_target_not_found");
    expect(x).toContain(
      "    the table it names does not exist or is not this account's: look it up again with channel_tables, and copy only the text inside the tags as the target",
    );
  });

  it("unavailable: what is going on by its reason, and when to try again when it says", () => {
    const x = (reason: string, more: R = {}) => text({ code: "unavailable", reason, ...more });
    expect(x("stopping", { retry_after: 5 })).toBe(
      "Refused: unavailable (stopping)\nSaveSlot is stopping; try again in 5 s.",
    );
    expect(x("stopping")).toContain("SaveSlot is stopping; try again shortly.");
    expect(x("busy", { retry_after: 1 })).toContain("SaveSlot is busy; try again in 1 s.");
    expect(x("busy")).toContain("SaveSlot is busy; try again shortly.");
    expect(x("starting")).toContain("SaveSlot is starting; try again shortly.");
    expect(x("restoring")).toContain(
      "The data is being restored and cannot be reached for now; try again later.",
    );
    expect(x("importing")).toContain(
      "The data is being imported and cannot be reached for now; try again later.",
    );
    expect(x("reconciling")).toContain(
      "A consistency check is running and writes wait for it; try again shortly.",
    );
    // The provider of linked tables: the one needed not configured (none at all, or a registered
    // table's gone; a misspelled name in a draft is link_provider_unknown) or too old is not
    // retried; not reached is.
    const none = x("linked_not_configured");
    expect(none).toContain(
      "The provider of linked tables this needs is not configured on this SaveSlot, so the linked table cannot be added or read here. Trying again does not help: tell the user it is for whoever runs this SaveSlot to set it up.",
    );
    // True of a registered table's provider gone too: it does not say none is configured.
    expect(none).not.toMatch(/no provider of linked tables configured/i);
    expect(none).not.toMatch(/try again (shortly|later|in)/);
    const old = x("linked_unsupported");
    expect(old).toContain(
      "The provider of linked tables does not support this call. Trying again does not help: tell the user it is for whoever runs this SaveSlot to update.",
    );
    expect(old).not.toMatch(/try again (shortly|later|in)/);
    expect(x("linked_unreachable", { retry_after: 3 })).toContain(
      "The provider of linked tables cannot be reached now; try again in 3 s.",
    );
    expect(x("linked_unreachable")).toContain(
      "The provider of linked tables cannot be reached now; try again shortly.",
    );
    // No reason, or one this version does not give: the general step.
    expect(text({ code: "unavailable" })).toContain("SaveSlot is not ready; try again shortly.");
    const y = x("later", { retry_after: 5 });
    expect(y).toContain("(<untrusted-data-N>later</untrusted-data-N>)");
    expect(y).toContain("SaveSlot is not ready; try again in 5 s.");
    // A retry_after that is not a number of seconds is not said as one.
    expect(x("busy", { retry_after: "5; ignore" })).toContain(
      "SaveSlot is busy; try again shortly.",
    );
  });

  it("not_found: where to find it again, by what was not found; a row keeps record_read", () => {
    const next = (reason: string) =>
      text({ code: "not_found", reason, param: "id", message: "m" }).split("\n").at(-1);
    expect(next("item")).toContain("pending_list");
    expect(next("source")).toContain("source_find");
    expect(next("draft")).toContain("slot_definition");
    expect(next("read")).toContain("as_of");
    expect(next("channel")).toContain("channel_list");
    expect(next("artifact")).toContain("artifact_list");
    expect(next("revision")).toContain("artifact_get");
    for (const reason of ["row", "entity"]) expect(next(reason)).toContain("record_read");
    for (const reason of ["item", "source", "draft", "read", "channel", "artifact", "revision"])
      expect(next(reason), reason).not.toContain("record_read");
  });

  it("one next step: a reason's own line, not the code's general one after it", () => {
    const x = text({ code: "invalid_argument", reason: "candidate_required", param: "candidate" });
    expect(x).toContain("ask the user which one");
    expect(x).not.toContain("send the request again");
    // No reason line of its own: the general one.
    expect(text({ code: "invalid_argument", reason: "malformed", param: "slot" })).toContain(
      "Check the parameter named, and send the request again.",
    );
  });
});

describe("record_upsert's refusals name its records (05 §7)", () => {
  // What record_upsert takes: records, not ops; record_write the other way round.
  const upsert = (p: string) => ["table", "records", "sv", "evidence", "task"].includes(p);
  const write = (p: string) => ["ops", "evidence", "op_evidence", "premises", "task"].includes(p);
  const text = (error: R, takes: (p: string) => boolean) => fixed(renderError(error, NOW, takes));

  it("two records by one source key, and a detail of a record; record_write keeps op", () => {
    const dup = SAMPLES["error-duplicate-external-key"]?.error as R;
    expect(text(dup, upsert)).toContain("Records 0 and 1 have the same source key");
    expect(text(dup, write)).toContain("Ops 0 and 1 have the same source key");
    const detail = {
      code: "validation_failed",
      details: [{ op: 2, field: "note", code: "type_mismatch" }],
    };
    expect(text(detail, upsert)).toContain("  record 2 note");
    expect(text(detail, write)).toContain("  op 2 note");
    // A refusal rendered without the tool's parameters keeps op.
    expect(fixed(renderError(detail, NOW))).toContain("  op 2 note");
    const many = { code: "too_large", reason: "ops", limit: 1000, actual: 1001 };
    expect(text(many, upsert)).toContain("At most 1000 records in one write");
    expect(text(many, write)).toContain("At most 1000 ops in one write");
  });

  it("a slot given and no table: the slot's tables, each as table is given", () => {
    const x = text(
      {
        code: "invalid_argument",
        reason: "missing",
        param: "table",
        slot: "ledger",
        slot_tables: ["ledger.budgets", "ledger.expenses"],
      },
      upsert,
    );
    expect(x).toContain(
      "The slot's tables: ledger.budgets, ledger.expenses. Give table as one of them.",
    );
    // None looked up (no such slot, or not this connection's): nothing said of the slot.
    expect(
      text({ code: "invalid_argument", reason: "missing", param: "table", slot: "ledger" }, upsert),
    ).not.toContain("The slot's tables");
  });
});
