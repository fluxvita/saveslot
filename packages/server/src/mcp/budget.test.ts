// The result budget (05-surfaces §3), on results taken from a running service and a small budget:
// a page cut where the budget ends and asked for again for that many, saying shown of total, its
// next page from the first not shown; a single entry or a result that is no page over the budget
// refused as too large; a receipt never refused, shortened, keeping what it must; a result that
// fits left as it is.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { budgetFor, sizeOfText } from "./budget.ts";
import type { ToolName } from "./names.ts";
import { renderError, renderResult, renderStrict } from "./render.ts";
import { BUDGET } from "./result-budget.ts";
import { SAMPLES } from "./samples.fixture.ts";

/** What a result cut at the budget says of the cut. */
const CUT = ` (cut at the result limit of ${BUDGET} bytes)`;

type R = Record<string, unknown>;

/** What the kernel does with the budget's fit: measure once, compute again for what it keeps. */
async function fit(
  tool: ToolName,
  result: R,
  budget: number,
  again: (limit: number) => Promise<R>,
): Promise<R> {
  const b = budgetFor(tool, budget);
  const keep = b.fit(result);
  return b.finish(keep === undefined ? result : await again(keep));
}
const sample = (k: string): R => {
  const s = SAMPLES[k];
  if (s === undefined) throw new Error(k);
  return structuredClone(s.result);
};
const CURSOR = `cur_abc.${"A".repeat(43)}`;
const CROCK = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const rowId = (i: number) =>
  `r_${Array.from({ length: 26 }, (_, k) => CROCK[(i >> (k % 5)) % 32]).join("")}`;

/** A query page of `n` rows, each with a long note, of `total`. */
function page(n: number, total: number): R {
  const q = sample("query");
  const row = (q["rows"] as R[])[0] as R;
  return {
    ...q,
    total,
    rows: Array.from({ length: n }, (_, i) => ({
      ...row,
      row: rowId(i),
      values: { ...(row["values"] as R), note: `note ${i} ${"x".repeat(200)}` },
    })),
    next_cursor: CURSOR,
  };
}

describe("a page over the budget", () => {
  it("is cut where the budget ends and asked for again for that many: shown of total, the next page", async () => {
    const full = page(50, 500);
    const budget = 3000;
    const asked: number[] = [];
    const out = await fit("record_read", full, budget, async (limit) => {
      asked.push(limit);
      return { ...page(limit, 500), next_cursor: CURSOR };
    });
    expect(asked).toHaveLength(1);
    const shown = asked[0] ?? 0;
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(50);
    expect((out["rows"] as unknown[]).length).toBe(shown);
    expect(out["truncated"]).toEqual({ shown, total: 500 });
    const text = renderResult("record_read", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(budget);
    expect(text).toContain(`Showing ${shown} of 500 rows${CUT}; next page: cursor=${CURSOR}`);
    expect(text).toContain(
      "; for the latest first, pass order with one of its time fields and dir desc",
    );
    // One more row would not have fitted.
    const more = { ...page(shown + 1, 500), truncated: { shown: shown + 1, total: 500 } };
    // (less the room kept for the line of the next page's handle)
    expect(sizeOfText(renderResult("record_read", more))).toBeGreaterThan(budget - 1_200);
  });

  it("the catalog's list is cut by tables", async () => {
    const cat = sample("catalog_list");
    const slot = (cat["slots"] as R[])[0] as R;
    const tables = Array.from({ length: 40 }, (_, i) => ({
      table: `t${i}`,
      kind: "base",
      description: "d".repeat(150),
    }));
    const full = { ...cat, total: 40, slots: [{ ...slot, tables }] };
    // Room for the slot's lines (its hints with theirs) and the next page's handle, and a few tables.
    const out = await fit("slot_list", full, 2500, async (limit) => ({
      ...cat,
      total: 40,
      slots: [{ ...slot, tables: tables.slice(0, limit) }],
      next_cursor: CURSOR,
    }));
    const shown = (((out["slots"] as R[])[0] ?? {})["tables"] as unknown[]).length;
    expect(out["truncated"]).toEqual({ shown, total: 40 });
    expect(sizeOfText(renderResult("slot_list", out))).toBeLessThanOrEqual(2500);
  });

  it("one entry larger than the budget: too large", async () => {
    await expect(
      fit("record_read", page(3, 3), 100, async () => {
        throw new Error("not asked for none");
      }),
    ).rejects.toMatchObject({
      code: "too_large",
      detail: { reason: "result_budget" },
    });
  });

  it("the page computed again that still does not fit: the adapter's fault, not the caller's", async () => {
    // By construction it cannot happen (one read, room kept); should it, it is an internal error.
    await expect(
      fit("record_read", page(50, 500), 3000, async () => page(50, 500)),
    ).rejects.toThrow(/did not fit/);
  });
});

describe("a sql result over the budget", () => {
  /** The sql sample of reads.samples.json, as a running service gave it. */
  const SQL = (
    JSON.parse(readFileSync(new URL("./reads.samples.json", import.meta.url), "utf8")) as Record<
      string,
      { result: R }
    >
  )["sql"]?.result as R;
  /** A sql result of `n` rows, each with a long note. */
  const rows = (n: number): R => {
    const q = structuredClone(SQL);
    return {
      ...q,
      rows: Array.from({ length: n }, (_, i) => [
        "food",
        "4.5",
        "3",
        `note ${i} ${"x".repeat(200)}`,
      ]),
    };
  };

  it("is cut where the budget ends, asked for again with that many as max_rows; no cursor, the rest said", async () => {
    const budget = 3000;
    const asked: number[] = [];
    const out = await fit("record_sql", rows(50), budget, async (n) => {
      asked.push(n);
      return { ...rows(n), next_cursor: CURSOR };
    });
    const shown = asked[0] ?? 0;
    expect(asked).toHaveLength(1);
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(50);
    expect(out["truncated"]).toEqual({ shown });
    const text = renderResult("record_sql", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(budget);
    expect(text).not.toContain(CURSOR);
    expect(text).toContain(`Showing the first ${shown} rows${CUT}; there are more.`);
    expect(text).toContain(
      "; for the latest first, ORDER BY a time column DESC with a condition on it.",
    );
  });

  it("keeps no room for a handle it never gives: the rows fill the budget to within one row", async () => {
    const budget = 3000;
    let shown = 0;
    const out = await fit("record_sql", rows(50), budget, async (n) => {
      shown = n;
      return rows(n);
    });
    const size = sizeOfText(renderResult("record_sql", out));
    // One more row (some 230 bytes) would not fit; the 1,200 bytes a handle takes are not kept.
    expect(size).toBeLessThanOrEqual(budget);
    expect(budget - size).toBeLessThan(600);
    expect(shown).toBeGreaterThan(0);
  });

  it("one row larger than the budget: too large, to select less in the statement", async () => {
    const error = await fit("record_sql", rows(3), 100, async () => {
      throw new Error("not asked for none");
    }).catch((e: { code: string; detail: Record<string, unknown> }) => e);
    expect(error).toMatchObject({
      code: "too_large",
      detail: { reason: "result_budget", narrow_by: ["sql"] },
    });
    expect(
      renderError({ code: "too_large", ...(error as { detail: Record<string, unknown> }).detail }),
    ).toContain("To read less: select fewer or shorter columns, or aggregate (sql).");
  });
});

describe("a page of changes over the budget", () => {
  const changes = (n: number, total: number): R => {
    const h = JSON.parse(
      readFileSync(new URL("./reads.samples.json", import.meta.url), "utf8"),
    ) as Record<string, { result: R }>;
    const r = (h["history-changes-event"] as { result: R }).result;
    const one = (r["changes"] as R[])[0] as R;
    return {
      ...r,
      total,
      changes: Array.from({ length: n }, (_, i) => ({
        ...one,
        seq: 1000 - i,
        fields: { note: { after: `note ${i} ${"x".repeat(200)}` } },
      })),
      next_cursor: CURSOR,
    };
  };

  it("is cut where the budget ends, and asked for again for that many", async () => {
    const budget = 3000;
    const asked: number[] = [];
    const out = await fit("history_show", changes(50, 500), budget, async (limit) => {
      asked.push(limit);
      return changes(limit, 500);
    });
    const shown = asked[0] ?? 0;
    expect(asked).toHaveLength(1);
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(50);
    expect((out["changes"] as unknown[]).length).toBe(shown);
    expect(out["truncated"]).toEqual({ shown, total: 500 });
    const text = renderResult("history_show", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(budget);
    expect(text).toContain(`Showing ${shown} of 500 changes${CUT}; next page: cursor=${CURSOR}`);
  });

  it("one change larger than the budget: too large, no smaller limit (it takes one), the same read on the CLI or HTTP", async () => {
    const error = await fit("history_show", changes(3, 3), 100, async () => {
      throw new Error("not asked for none");
    }).catch((e: { detail: Record<string, unknown> }) => e);
    expect(error).toMatchObject({
      code: "too_large",
      detail: { narrow_by: [], read_whole: "history", whole_of: "show" },
    });
    const text = renderError({
      code: "too_large",
      ...(error as { detail: Record<string, unknown> }).detail,
    });
    expect(text).toContain(
      "make the same read on the command line (saveslot history show … --json) or over HTTP",
    );
    expect(text).not.toContain("limit");
  });
});

describe("too large: how to ask for less (05 §7)", () => {
  it("the error names the parameters, and its text says how, with no data", async () => {
    const error = await fit("slot_list", sample("catalog_table"), 100, async () => ({})).catch(
      (e: { code: string; detail: Record<string, unknown> }) => e,
    );
    expect(error).toMatchObject({ detail: { reason: "result_budget", narrow_by: ["tables"] } });
    const text = renderError({
      code: "too_large",
      ...(error as { detail: Record<string, unknown> }).detail,
    });
    expect(text).toContain("To read less: fewer tables (tables).");
    expect(text).not.toContain("untrusted-data");
    const q = await fit("record_read", page(3, 3), 100, async () => {
      throw new Error("not asked for none");
    }).catch((e: { detail: Record<string, unknown> }) => e);
    expect(
      renderError({ code: "too_large", ...(q as { detail: Record<string, unknown> }).detail }),
    ).toContain("To read less: ask for fewer fields (fields).");
  });
});

describe("a result that is no page, over the budget", () => {
  it("is refused as too large", async () => {
    await expect(
      fit("slot_list", sample("catalog_table"), 100, async () => ({})),
    ).rejects.toMatchObject({ code: "too_large", detail: { reason: "result_budget" } });
  });
});

describe("a receipt over the budget", () => {
  it("is not refused: shortened, keeping its number, each op's target and ver, and its items", async () => {
    const w = sample("write_conflict");
    const ops = Array.from({ length: 30 }, () => (w["ops"] as R[])[0]);
    const big = { ...w, ops };
    const budget = sizeOfText(renderResult("record_write", big)) - 100;
    const out = await fit("record_write", big, budget, async () => {
      throw new Error("a receipt is not asked for again");
    });
    expect(out["omitted"]).toContain("field_results");
    expect(out["seq"]).toBe(w["seq"]);
    expect(out["pending"]).toEqual(w["pending"]);
    for (const op of out["ops"] as R[]) {
      expect(op).toHaveProperty("target");
      expect(op).toHaveProperty("ver");
      expect(op).not.toHaveProperty("fields");
    }
    const text = renderResult("record_write", out);
    expect(text).toContain(
      "The receipt was shortened to fit; the write is recorded, not all of it in effect.",
    );
    expect(text).toContain("pi_8VEZWJ3J7BMKMXTV");
    // The field results are gone: the status says no more than the items tell (#1138).
    expect(text.split("\n")[0]).toContain("Recorded, not all of it in effect");
  });

  it("a shortened receipt with an item awaiting confirmation still says it awaits", async () => {
    const w = sample("write_conflict");
    const ops = Array.from({ length: 30 }, () => (w["ops"] as R[])[0]);
    const awaiting = {
      ...w,
      ops,
      pending: [
        { id: "pi_8VEZWJ3J7BMKMXTV", type: "awaiting_confirmation", reason: "nothing_to_revert" },
      ],
    };
    const budget = sizeOfText(renderResult("record_write", awaiting)) - 100;
    const out = await fit("record_write", awaiting, budget, async () => {
      throw new Error("a receipt is not asked for again");
    });
    expect(out["omitted"]).toContain("field_results");
    const text = renderResult("record_write", out);
    expect(text.split("\n")[0]).toContain("Recorded, awaiting confirmation");
    expect(text).not.toContain("Recorded, not in effect");
  });
});

describe("a result within the budget", () => {
  it("is as it was, not asked for again", async () => {
    const q = sample("query");
    const out = await fit("record_read", q, 100_000, async () => {
      throw new Error("not asked again");
    });
    expect(out).toEqual(q);
  });
});

describe("a receipt shortened says what it left out, and nothing it did not see", () => {
  it("an op whose field results were left out says so, never 'no change'", async () => {
    const w = sample("write_conflict");
    const big = { ...w, ops: Array.from({ length: 40 }, () => (w["ops"] as R[])[0]) };
    const budget = sizeOfText(renderResult("record_write", big)) - 200;
    const out = await fit("record_write", big, budget, async () => ({}));
    const text = renderResult("record_write", out);
    expect(text).toContain("field results left out of this receipt");
    expect(text).not.toContain("no change");
    expect(out["omitted"]).toEqual(["field_results"]);
  });

  it("resolve's receipt: the write in it is shortened, and says so", async () => {
    const w = sample("write_conflict");
    const r = {
      ...sample("resolve"),
      write: { ...w, ops: Array.from({ length: 40 }, () => (w["ops"] as R[])[0]) },
    };
    const budget = sizeOfText(renderResult("pending_resolve", r)) - 200;
    const out = await fit("pending_resolve", r, budget, async () => ({}));
    expect((out["write"] as R)["omitted"]).toContain("field_results");
    expect(renderResult("pending_resolve", out)).toContain("The receipt was shortened to fit");
    expect(renderResult("pending_resolve", out)).not.toContain("took effect");
    expect(sizeOfText(renderResult("pending_resolve", out))).toBeLessThanOrEqual(budget);
  });

  // A deletion's cancel brings back every row it removed: over the budget, its lists are cut and
  // it says so, not left whole (#1142).
  it("a cancellation's receipt: its lists cut, the largest first, and it says so", async () => {
    const row = (i: number) => ({
      target: { table: "lunches", row: `r_${String(i).padStart(26, "0")}` },
      ver: `v${i}.0`,
    });
    const r = {
      id: `pi_${"K".repeat(16)}`,
      type: "deletion",
      decision: "cancel",
      item_ver: `iv_${"K".repeat(16)}.43.0`,
      status: "resolved",
      cancelled: {
        rows: Array.from({ length: 2000 }, (_, i) => row(i)),
        reverted: [],
        restored: [`pi_${"B".repeat(16)}`],
        kept_superseded: [],
        kept_effective: [],
        rejudged: [],
        derived: [],
      },
    };
    const budget = 6_000;
    expect(sizeOfText(renderResult("pending_resolve", r))).toBeGreaterThan(budget);
    const out = await fit("pending_resolve", r, budget, async () => ({}));
    const text = renderResult("pending_resolve", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(budget);
    expect((out["cancelled"] as R)["rows"]).toHaveLength(3);
    expect((out["cancelled"] as R)["restored"]).toEqual(r.cancelled.restored);
    expect(out["omitted"]).toEqual(["lists"]);
    expect(text).toContain("1997 more rows are not listed in this receipt.");
    expect(text).toContain("The receipt was shortened to fit; the cancellation took effect.");
  });

  // A repeated cancellation's receipt already omits `lists`: shortened too, it still counts the
  // rows it leaves out and says it was shortened, so that 2,000 rows do not read as 3.
  it("a repeated cancellation's receipt, shortened: it counts the rows left out and says so", async () => {
    const row = (i: number) => ({
      target: { table: "lunches", row: `r_${String(i).padStart(26, "0")}` },
      ver: `v${i}.0`,
    });
    const r = {
      id: `pi_${"K".repeat(16)}`,
      type: "deletion",
      decision: "cancel",
      item_ver: `iv_${"K".repeat(16)}.43.0`,
      status: "resolved",
      replayed: true,
      omitted: ["lists", "derived_values"],
      cancelled: {
        rows: Array.from({ length: 2000 }, (_, i) => row(i)),
        reverted: [],
        restored: [`pi_${"B".repeat(16)}`],
        kept_superseded: [],
        kept_effective: [],
        rejudged: [],
        derived: [],
      },
    };
    const budget = 6_000;
    expect(renderResult("pending_resolve", r)).not.toContain("also shortened");
    const out = await fit("pending_resolve", r, budget, async () => ({}));
    const text = renderResult("pending_resolve", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(budget);
    expect((out["cancelled"] as R)["rows"]).toHaveLength(3);
    expect(out["omitted"]).toEqual(["lists", "derived_values"]);
    expect(text).toContain("1997 more rows are not listed in this receipt.");
    expect(text).toContain(
      "A repeated receipt is rebuilt from the log and does not give the writes pending again or the derived values it changed; it was also shortened to fit.",
    );
  });

  // Thousands of items rendered: real work, which on a busy machine has outrun the default limit.
  it("however large, the text fits: 4000 ops; 3000 items and 3000 warnings", {
    timeout: 30_000,
  }, async () => {
    const w = sample("write_conflict");
    const op = (w["ops"] as R[])[0];
    const many = { ...w, ops: Array.from({ length: 4000 }, () => op) };
    const a = await fit("record_write", many, 100_000, async () => ({}));
    const at = renderResult("record_write", a);
    expect(at.length).toBeLessThanOrEqual(100_000);
    expect(at).toContain("more ops are left out of this receipt");
    expect(at).toContain("#13");
    const pending = (w["pending"] as R[])[0];
    const noisy = {
      ...w,
      pending: Array.from({ length: 3000 }, () => pending),
      warnings: Array.from({ length: 3000 }, () => ({ code: "ver_fallback", op: 0 })),
    };
    const b = await fit("record_write", noisy, 100_000, async () => ({}));
    expect(sizeOfText(renderResult("record_write", b))).toBeLessThanOrEqual(100_000);
    // At the very least: the operation number, the counts, and that it was shortened.
    const tiny = await fit("record_write", noisy, 400, async () => ({}));
    const tt = renderResult("record_write", tiny);
    expect(tt.length).toBeLessThanOrEqual(400);
    expect(tt).toContain("#13");
  });

  it("'lists' only when a list was cut", async () => {
    const w = sample("write_conflict");
    const big = { ...w, ops: Array.from({ length: 40 }, () => (w["ops"] as R[])[0]) };
    const out = await fit(
      "record_write",
      big,
      sizeOfText(renderResult("record_write", big)) - 200,
      async () => ({}),
    );
    expect(out["omitted"]).not.toContain("lists");
  });
});

describe("a value too long for the text", () => {
  it("is shown in part, saying how long it is; the page is not refused", async () => {
    const q = page(3, 3);
    const rows = q["rows"] as R[];
    (rows[1] as R)["values"] = { ...((rows[1] as R)["values"] as R), note: "y".repeat(13_000) };
    const out = await fit("record_read", q, 100_000, async () => {
      throw new Error("not cut");
    });
    const text = renderResult("record_read", out);
    expect(text.length).toBeLessThanOrEqual(100_000);
    // After the row's closing tag, naming the column (05-surfaces «Per-row boundary»).
    expect(text).toMatch(
      /"y{2000}" \| "54 CNY"<\/untrusted-data-[0-9a-f]{16}> \[note: the first 2000 of 13000 characters; this version reads no more of it over MCP: the whole value is read through the SaveSlot CLI or HTTP\] \(fields can leave this column out\) \| /,
    );
    // The stored value is not cut: only the text shows part of it.
    expect((((out["rows"] as R[])[1] ?? {})["values"] as R)["note"]).toHaveLength(13_000);
  });
});

describe("the numbers of a cut page agree", () => {
  it("the first line and Showing give the page's own total; the catalog counts tables", async () => {
    const out = await fit("record_read", page(50, 500), 3000, async (limit) => ({
      ...page(limit, 500),
      next_cursor: CURSOR,
    }));
    const shown = (out["rows"] as unknown[]).length;
    const text = renderResult("record_read", out);
    expect(text).toContain(`· ${shown} of 500 rows`);
    expect(text).toContain(`Showing ${shown} of 500 rows`);
    const noTotal = await fit(
      "record_read",
      { ...page(50, 500), total: undefined },
      3000,
      async (limit) => ({ ...page(limit, 500), total: undefined, next_cursor: CURSOR }),
    );
    expect(renderResult("record_read", noTotal)).toMatch(/Showing \d+ rows/);
  });
});

describe("the least receipt says only what it saw (05 §3)", () => {
  it("a replay whose original was deleted, with 3000 items: all three said, and items listed", {
    timeout: 30_000,
  }, async () => {
    const w = sample("write_conflict");
    const pending = (w["pending"] as R[])[0];
    const r = {
      ...w,
      replayed: true,
      original_deleted: { deletion: "pi_8VEZWJ3J7BMKMXTV" },
      ops: Array.from({ length: 4000 }, () => (w["ops"] as R[])[0]),
      pending: Array.from({ length: 3000 }, () => pending),
    };
    const out = await fit("record_write", r, 6000, async () => ({}));
    const text = renderResult("record_write", out);
    expect(text.length).toBeLessThanOrEqual(6000);
    expect(text).toContain(
      "This is the receipt of an earlier identical request; nothing new was recorded.",
    );
    expect(text).toContain("The original write was deleted (pi_8VEZWJ3J7BMKMXTV)");
    expect(text).toContain("The receipt was shortened to fit. history_changes shows all of it.");
    expect(text).not.toContain("took effect");
    expect(text).toContain("Pending: pi_8VEZWJ3J7BMKMXTV");
    expect(text).toMatch(/\d+ pending items are left out of this receipt/);
  });
});

describe("every untrusted part shown in part past its limit", () => {
  it("a writer's name of 60000 characters", () => {
    const h = sample("history");
    const entries = (h["entries"] as R[]).map((e) => ({
      ...e,
      actor: { kind: "connection", id: "x", name: "n".repeat(60_000) },
    }));
    const text = renderResult("history_show", { ...h, entries });
    expect(text.length).toBeLessThan(10_000);
    expect(text).toContain(
      "[the first 2000 of 60000 characters; this version reads no more of it over MCP: the whole value is read through the SaveSlot CLI or HTTP]",
    );
  });

  it("a long string in JSON as written: cut there, the lead says so", () => {
    const c = sample("catalog_schema");
    const doc = c["document"] as R;
    const long = { ...c, document: { ...doc, timezone: "t".repeat(5000) } };
    const text = renderResult("slot_list", long);
    expect(text).toContain("1 string below shows its first 2000 characters only");
    expect(text.length).toBeLessThan(6000);
  });
});

describe("a schema draft's receipt over the budget (05 §3)", () => {
  const created = (
    JSON.parse(
      readFileSync(new URL("./schema-drafts.samples.json", import.meta.url), "utf8"),
    ) as Record<string, { result: R }>
  )["schema-draft-created"]?.result as R;
  /** The receipt of a slot of `tables` tables of `fields` fields each. */
  const big = (tables: number, fields: number): R => {
    const doc = created["document"] as R;
    const t0 = (doc["tables"] as R[])[0] as R;
    const f0 = (t0["fields"] as R[])[1] as R;
    const ts = Array.from({ length: tables }, (_, i) => ({
      ...t0,
      name: `table_${i}`,
      description: "d".repeat(200),
      fields: Array.from({ length: fields }, (_, k) => ({
        ...f0,
        name: `field_${k}`,
        description: "e".repeat(200),
      })),
    }));
    const changes = ts.map((t) => ({ target: { table: t.name }, change: "add_table" }));
    return { ...created, document: { ...doc, tables: ts }, changes };
  };

  it("100 tables of 100 fields: within the budget, its changes and document left out, said so", () => {
    const b = budgetFor("slot_create", 100_000);
    const r = big(100, 100);
    expect(b.fit(r)).toBeUndefined();
    const out = b.finish(r);
    const text = renderResult("slot_create", out);
    expect(text.length).toBeLessThanOrEqual(100_000);
    expect(out).toMatchObject({ slot: created["slot"], sv: 1, draft: created["draft"] });
    expect(out["omitted"]).toEqual(["changes", "document"]);
    expect(text).toContain("The receipt was shortened to fit; the slot was created.");
    expect(text).toContain("slot_describe shows them");
    expect(text).not.toContain('"json"');
  });

  it("60 tables of 300 fields: the document left out, the text within the budget", () => {
    const out = budgetFor("slot_create", 100_000).finish(big(60, 300));
    expect(sizeOfText(renderResult("slot_create", out))).toBeLessThanOrEqual(100_000);
    expect(out["omitted"]).toContain("document");
  });

  it("a little over: only its changes go", () => {
    const r = big(3, 3);
    const budget = sizeOfText(renderResult("slot_create", { ...r, changes: [] })) + 200;
    const out = budgetFor("slot_create", budget).finish({
      ...r,
      changes: Array.from({ length: 200 }, () => ({ change: "drop_field", class: "x" })),
    });
    expect(out["omitted"]).toEqual(["changes"]);
    expect(out["document"]).toEqual(r["document"]);
  });

  it("one that fits is left as it is", () => {
    expect(budgetFor("slot_create", 100_000).finish(created)).toBe(created);
  });

  const pending = (
    JSON.parse(
      readFileSync(new URL("./schema-drafts.samples.json", import.meta.url), "utf8"),
    ) as Record<string, { result: R }>
  )["schema-draft-change-pending"]?.result as R;
  const boards = (n: number): R[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `ar_${String(i).padStart(16, "0")}`,
      title: "t".repeat(60),
    }));

  it("a change with long lists: its changes and document go, then the boards' titles; the version it was written on stays", () => {
    const r: R = {
      ...pending,
      affected_artifacts: boards(40),
      impact: {
        ...(pending["impact"] as R),
        derived_changed: Array.from({ length: 100 }, (_, i) => ({ table: `d.t_${i}`, rows: 3 })),
      },
    };
    const withoutTitles = {
      ...r,
      changes: [],
      document: undefined,
      affected_artifacts: boards(40).map(({ id }) => ({ id })),
      omitted: ["changes", "document", "affected_artifacts"],
    };
    const budget = sizeOfText(renderResult("slot_change", withoutTitles)) + 10;
    const out = budgetFor("slot_change", budget).finish(r);
    expect(out["omitted"]).toEqual(["changes", "document", "affected_artifacts"]);
    expect(out["affected_artifacts"]).toEqual(boards(40).map(({ id }) => ({ id })));
    expect(out["artifacts_omitted"]).toBeUndefined();
    expect((out["impact"] as R)["derived_changed"]).toEqual((r["impact"] as R)["derived_changed"]);
    const text = renderResult("slot_change", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(budget);
    expect(text).toContain("(IDs only, to fit): ar_0000000000000000, ");
    expect(text).not.toContain("t".repeat(60));
    // The document left out: the head still says the version it was written on.
    const base = (pending["document"] as R)["base_version"];
    expect(text).toContain(`schema v${base} → v`);
  });

  it("many boards: the first IDs that fit, how many of how many, and how to find the rest", () => {
    const r: R = { ...pending, affected_artifacts: boards(3000) };
    const out = budgetFor("slot_change", BUDGET).finish(r);
    expect(out["omitted"]).toEqual(["changes", "document", "affected_artifacts"]);
    const shown = (out["affected_artifacts"] as R[]).length;
    expect(shown).toBeGreaterThan(1000);
    expect(shown).toBeLessThan(3000);
    expect(out["artifacts_omitted"]).toBe(3000 - shown);
    expect(out["affected_artifacts"]).toEqual(boards(shown).map(({ id }) => ({ id })));
    const text = renderResult("slot_change", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(BUDGET);
    expect(text).toContain(`. Showing ${shown} of 3000 boards, IDs only: ar_0000000000000000, `);
    expect(text).toContain(
      `The other ${3000 - shown} are not listed, and no read lists them again: artifact_list lists every board, and artifact_get on each shows whether its queries use the tables or fields this change drops or renames.`,
    );
    expect(text).toContain(
      "The receipt was shortened to fit; the draft was submitted all the same.",
    );
  });

  it("many boards, for a credential without the Artifact tools: tell the user how many", () => {
    const who = { scoped: false, schema: true, artifact: false };
    const r: R = { ...pending, affected_artifacts: boards(3000) };
    const out = budgetFor("slot_change", BUDGET, undefined, who).finish(r);
    const shown = (out["affected_artifacts"] as R[]).length;
    expect(out["artifacts_omitted"]).toBe(3000 - shown);
    const text = renderResult("slot_change", out, undefined, who);
    expect(sizeOfText(text)).toBeLessThanOrEqual(BUDGET);
    expect(text).toContain(
      `tell the user they may need changing. Showing ${shown} of 3000 boards, IDs only: ar_0000000000000000, `,
    );
    expect(text).toContain(
      `The other ${3000 - shown} are not listed: tell the user 3000 boards may need changing.`,
    );
    expect(text).not.toContain("artifact_list");
    expect(text).not.toContain("artifact_get");
  });

  it("the worst case of what is never cut fits: warnings and derived changes of 100 tables (08 table limit)", () => {
    // 05 §3: warnings and impact.derived_changed are not cut, because a slot has at most 100
    // tables with names of at most 63 characters, and a draft gives at most one warning and one
    // derived change per table. If either limit is raised, or a per-table warning is added, this
    // fails first, and how they are cut is decided then.
    const slot = "s".repeat(63);
    const tables = Array.from({ length: 100 }, (_, i) => `${slot}.${String(i).padStart(63, "t")}`);
    const r: R = {
      ...pending,
      slot,
      draft: "d_MY71WHKPK8AJ7V97",
      superseded_draft: "d_46BEK7NN1HFCB4T9",
      item: {
        ...(pending["item"] as R),
        user_session_only: ["confirm"],
        confirm_url: `https://${"h".repeat(60)}.example/confirm/${"A".repeat(22)}`,
      },
      // Never left out (05 §3): the link line counts against the room the two lists leave.
      link: `https://${"h".repeat(60)}.example/view/slots/sl_${"7".repeat(16)}`,
      impact: {
        ...(pending["impact"] as R),
        rows_affected: 9_999_999,
        derived_changed: tables.map((table) => ({ table, rows: 9_999_999 })),
      },
      warnings: tables.map((table, i) => ({
        code: i % 2 === 0 ? "group_key_free_text" : "single_field_external_key",
        table,
      })),
      affected_artifacts: boards(3000),
    };
    const out = budgetFor("slot_change", BUDGET).finish(r);
    expect(out["warnings"]).toEqual(r["warnings"]);
    expect((out["impact"] as R)["derived_changed"]).toEqual((r["impact"] as R)["derived_changed"]);
    expect(out["link"]).toBe(r["link"]);
    expect(renderStrict("slot_change", out)).toContain(r["link"] as string);
    // With the cut parts gone, room to spare: no cut rule for these two is needed yet.
    const { affected_artifacts: _a, artifacts_omitted: _o, ...rest } = out;
    const least = { ...rest, omitted: ["changes", "document"] };
    // Rendered strictly: a shape the renderer refuses would be measured as its JSON instead.
    const size = sizeOfText(renderStrict("slot_change", least));
    expect(size).toBeLessThanOrEqual(BUDGET - 3_000);
    expect(sizeOfText(renderStrict("slot_change", out))).toBeLessThanOrEqual(BUDGET);
  });

  it("a waiting change whose changes were left out is never confirmed as one that loses no data", () => {
    // A drop of a table with records among many changes: shortened, the changes go, and with them
    // what said one loses data. The receipt then asks as for one that does (05 §4.3, R3).
    const r: R = {
      ...created,
      target_sv: 2,
      outcome: "pending",
      item: { id: "pi_47G7WJXFA1PQC58N", item_ver: "1" },
      changes: [
        { target: { table: "visits" }, change: "drop_table", destructive: true },
        ...Array.from({ length: 200 }, (_, i) => ({
          target: { table: `t_${i}` },
          change: "add_table",
        })),
      ],
    };
    const budget = sizeOfText(renderResult("slot_change", { ...r, changes: [] })) + 200;
    const out = budgetFor("slot_change", budget).finish(r);
    expect(out["omitted"]).toContain("changes");
    const text = renderResult("slot_change", out);
    expect(text).not.toContain("If the user asked for these changes, confirm it");
    expect(text).toContain("the user agrees to it only after being told what goes");
    expect(text).toContain("pending_show pi_47G7WJXFA1PQC58N");
  });
});

describe("the budget's number", () => {
  // A host may not put a longer result in the context: Claude Code saves an MCP result over
  // 50,000 characters to a file for the model to search, and cuts one over 25,000 tokens. Results
  // of one turn over 200,000 characters together are saved too. Measured in Claude Code 2.1, a
  // result took at most about 0.63 tokens per UTF-8 byte (mostly ASCII; mostly Chinese took about
  // 0.44, about 1.0 per character), so bytes bound tokens for every script.
  it("keeps a result whole in a host that saves or cuts a longer one, for every script", () => {
    expect(BUDGET * 0.63).toBeLessThan(25_000);
    // A byte is at most one character: no result reaches the save-to-file threshold.
    expect(BUDGET).toBeLessThan(50_000);
    // Five full results in one turn stay under the turn's 200,000 characters (six would not).
    expect(BUDGET * 5).toBeLessThanOrEqual(200_000);
  });

  it("counts bytes: a page of Chinese notes is cut at the budget's bytes, not its characters", async () => {
    const q = sample("query");
    const row = (q["rows"] as R[])[0] as R;
    const zh = (n: number, total: number): R => ({
      ...q,
      total,
      rows: Array.from({ length: n }, (_, i) => ({
        ...row,
        row: rowId(i),
        values: {
          ...(row["values"] as R),
          note: `第 ${i} 条：${"晚饭和朋友在湖边吃烧烤".repeat(60)}`,
        },
      })),
      next_cursor: CURSOR,
    });
    const out = await fit("record_read", zh(200, 1000), BUDGET, async (limit) => zh(limit, 1000));
    const text = renderResult("record_read", out);
    expect(out["truncated"]).toMatchObject({ total: 1000 });
    expect(sizeOfText(text)).toBeLessThanOrEqual(BUDGET);
    // Three bytes a character: far fewer characters than the budget's number.
    expect(text.length).toBeLessThan(BUDGET / 2);
  });
});

describe("a deletion over the budget", () => {
  const SAMPLE = JSON.parse(readFileSync(new URL("./reads.samples.json", import.meta.url), "utf8"))[
    "sources-deletion-preview"
  ].result as R;
  const RECEIPT = JSON.parse(
    readFileSync(new URL("./receipts.samples.json", import.meta.url), "utf8"),
  )["delete-receipt"].result as R;
  const many = <T>(xs: readonly T[], n: number): T[] =>
    Array.from({ length: n }, (_, i) => xs[i % xs.length] as T);

  it("a preview has no page in this version: too large, to preview fewer sources", () => {
    const b = budgetFor("deletion_preview", 2_000, "deletion_preview");
    const big = { ...SAMPLE, rows: many(SAMPLE["rows"] as R[], 40) };
    expect(() => b.finish(big)).toThrow(
      expect.objectContaining({
        code: "too_large",
        detail: expect.objectContaining({ reason: "result_budget", narrow_by: ["sources"] }),
      }),
    );
    expect(b.finish(SAMPLE)).toEqual(SAMPLE);
  });

  it("a receipt is not refused: its rows keep their target, result and ver, then the first that fit, and it says so", () => {
    // A row deleted whole has no new ver: shortened, it is still said to be deleted, not kept.
    // One there only after the deletion is still said to come back.
    const rows = many(RECEIPT["rows"] as R[], 400).map((r, i) =>
      r["ver"] === undefined
        ? r
        : {
            ...r,
            ver: `v${16 + i}.0`,
            ...(i < 2 ? { result: "fields_reverted", absent_before: true } : {}),
          },
    );
    expect(rows.some((r) => r["result"] === "deleted" && r["ver"] === undefined)).toBe(true);
    expect(rows.slice(0, 2).some((r) => r["absent_before"] === true)).toBe(true);
    const big = { ...RECEIPT, rows, rows_total: rows.length };
    const out = budgetFor("deletion_apply", 6_000).finish(big);
    expect(sizeOfText(renderResult("deletion_apply", out))).toBeLessThanOrEqual(6_000);
    expect(out["deletion"]).toEqual(RECEIPT["deletion"]);
    expect(out["seq"]).toBe(RECEIPT["seq"]);
    expect(out["omitted"]).toEqual(expect.arrayContaining(["rows"]));
    const kept = out["rows"] as R[];
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(rows.length);
    for (const [i, r] of kept.entries()) {
      const was = rows[i] as R;
      expect(r).toEqual({
        target: was["target"],
        result: was["result"],
        ...(was["absent_before"] === true ? { absent_before: true } : {}),
        ...(was["ver"] !== undefined ? { ver: was["ver"] } : {}),
      });
    }
    const text = renderResult("deletion_apply", out);
    expect(text).toContain("comes back: it did not exist before the deletion");
    const deleted = rows.find((r) => r["result"] === "deleted") as R;
    const gone = (deleted["target"] as R)["row"] as string;
    expect(text).toContain(`lunches ${gone} whole row deleted`);
    expect(text).not.toContain(`lunches ${gone} kept`);
    expect(text).toContain("The receipt was shortened to fit; the deletion took effect.");
    expect(text).toContain(
      `${rows.length - kept.length} more rows are not listed in this receipt.`,
    );
  });

  it("a shortened receipt keeps every item the deletion generated, and cuts only the lists it must, largest first", () => {
    const target = (i: number) => ({ table: "lunches", row: `r_${String(i).padStart(26, "0")}` });
    const awaiting = Array.from({ length: 50 }, (_, i) => ({
      seq: 20 + i,
      target: target(i),
      item: {
        id: `pi_A${String(i).padStart(15, "0")}`,
        item_ver: `iv_A${String(i).padStart(15, "0")}.30.0`,
      },
      impact: "becomes_awaiting",
    }));
    const effective = Array.from({ length: 50 }, (_, i) => ({
      seq: 100 + i,
      target: target(100 + i),
      fields: { note: "x".repeat(800) },
      item: `pi_B${String(i).padStart(15, "0")}`,
      item_becomes: "superseded",
    }));
    const big = {
      ...RECEIPT,
      now_awaiting: awaiting,
      now_awaiting_total: awaiting.length,
      now_effective: effective,
      now_effective_total: effective.length,
    };
    const budget = 36_000;
    expect(sizeOfText(renderResult("deletion_apply", big))).toBeGreaterThan(budget);
    const out = budgetFor("deletion_apply", budget).finish(big);
    const text = renderResult("deletion_apply", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(budget);
    expect(out["now_awaiting"]).toEqual(awaiting);
    for (const a of awaiting) expect(text).toContain(a.item.id);
    expect(out["now_effective"]).toHaveLength(3);
    expect(text).toContain("(and 47 more)");
    expect(out["omitted"]).toEqual(expect.arrayContaining(["rows", "lists"]));
    // Only what had to go: the rows of the sample are all still there.
    expect(out["rows"]).toHaveLength((RECEIPT["rows"] as R[]).length);
  });

  it("the items a deletion generated stay whole even when theirs is the largest list", () => {
    const target = (i: number) => ({ table: "lunches", row: `r_${String(i).padStart(26, "0")}` });
    const awaiting = Array.from({ length: 50 }, (_, i) => ({
      seq: 20 + i,
      target: target(i),
      item: {
        id: `pi_A${String(i).padStart(15, "0")}`,
        item_ver: `iv_A${String(i).padStart(15, "0")}.30.0`,
      },
      impact: "becomes_awaiting",
    }));
    const effective = Array.from({ length: 10 }, (_, i) => ({
      seq: 100 + i,
      target: target(100 + i),
      fields: { note: "x".repeat(300) },
      item: `pi_B${String(i).padStart(15, "0")}`,
      item_becomes: "superseded",
    }));
    const big = {
      ...RECEIPT,
      now_awaiting: awaiting,
      now_awaiting_total: awaiting.length,
      now_effective: effective,
      now_effective_total: effective.length,
    };
    const size = (x: unknown) => JSON.stringify(x).length;
    expect(size(awaiting)).toBeGreaterThan(size(effective));
    const budget = sizeOfText(renderResult("deletion_apply", big)) - 1_000;
    const out = budgetFor("deletion_apply", budget).finish(big);
    const text = renderResult("deletion_apply", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(budget);
    expect(out["now_awaiting"]).toEqual(awaiting);
    for (const a of awaiting) expect(text).toContain(a.item.id);
    expect(out["omitted"]).toEqual(expect.arrayContaining(["lists"]));
  });

  it("a receipt cut for its derived values says derived, not lists, and counts the rest", () => {
    const derived = Array.from({ length: 60 }, (_, i) => ({
      table: "lunches_by_day",
      key: { day: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`, n: i },
      field: "total",
      before: { value: String(100 + i), unit: "CNY" },
      after: { value: String(90 + i), unit: "CNY" },
    }));
    const big = {
      ...RECEIPT,
      totals: { ...(RECEIPT["totals"] as R), derived: derived.length },
      derived,
      derived_total: derived.length,
    };
    const budget = sizeOfText(renderResult("deletion_apply", big)) - 500;
    const out = budgetFor("deletion_apply", budget).finish(big);
    const text = renderResult("deletion_apply", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(budget);
    expect(out["omitted"]).toEqual(["rows", "derived"]);
    expect(out["derived"]).toEqual(derived.slice(0, 3));
    expect(out["derived_total"]).toBe(60);
    expect(text).toContain("57 more derived changes are not listed in this receipt.");
  });

  it("a receipt keeps whole the lists the contract gives no total: boards, cleared keys, what is not deleted", () => {
    const boards = Array.from({ length: 60 }, (_, i) => ({
      id: `ar_${String(i).padStart(16, "0")}`,
      title: `Board ${i}`,
    }));
    const cleared = Array.from({ length: 12 }, (_, i) => ({
      table: `lunches_by_${i}`,
      count: i + 1,
    }));
    // Large enough that the rows must be cut too.
    const rows = many(RECEIPT["rows"] as R[], 400);
    const big = {
      ...RECEIPT,
      rows,
      rows_total: rows.length,
      affected_artifacts: boards,
      group_keys_cleared: cleared,
    };
    const budget = 12_000;
    expect(sizeOfText(renderResult("deletion_apply", big))).toBeGreaterThan(budget);
    const out = budgetFor("deletion_apply", budget).finish(big);
    const text = renderResult("deletion_apply", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(budget);
    expect(out["omitted"]).toEqual(["rows"]);
    expect(out["affected_artifacts"]).toEqual(boards);
    expect(out["group_keys_cleared"]).toEqual(cleared);
    expect(out["not_deleted"]).toEqual(RECEIPT["not_deleted"]);
    for (const k of ["affected_artifacts_total", "group_keys_cleared_total", "not_deleted_total"]) {
      expect(out).not.toHaveProperty(k);
    }
    for (const b of boards) expect(text).toContain(b.id);
  });

  it("a receipt cut for its warnings says lists and adds no warnings_total, which the contract does not give", () => {
    const warnings = Array.from({ length: 60 }, (_, i) => ({ code: "ver_fallback", op: i }));
    const big = { ...RECEIPT, warnings };
    const budget = sizeOfText(renderResult("deletion_apply", big)) - 200;
    const out = budgetFor("deletion_apply", budget).finish(big);
    expect(sizeOfText(renderResult("deletion_apply", out))).toBeLessThanOrEqual(budget);
    expect(out["omitted"]).toEqual(expect.arrayContaining(["lists"]));
    expect((out["warnings"] as unknown[]).length).toBeLessThan(60);
    expect(out).not.toHaveProperty("warnings_total");
  });

  it("a repeated receipt says it was shortened only when the budget shortened it", () => {
    const REPEATED = "does not give the rows' details";
    const ALSO = "it was also shortened to fit";
    // The kernel's repeat of a 300-row deletion: 200 rows listed, and the lists not rebuilt.
    const rows = many(RECEIPT["rows"] as R[], 200).map((r) => ({
      target: r["target"],
      result: r["result"],
      ...(r["ver"] !== undefined ? { ver: r["ver"] } : {}),
    }));
    for (const omitted of [["rows"], ["rows", "lists"]]) {
      const repeated = { ...RECEIPT, rows, rows_total: 300, replayed: true, omitted };
      const out = budgetFor("deletion_apply", 36_000).finish(repeated);
      const text = renderResult("deletion_apply", out);
      expect(text).toContain(REPEATED);
      expect(text).not.toContain(ALSO);
    }
    const small = budgetFor("deletion_apply", 6_000).finish({
      ...RECEIPT,
      rows,
      rows_total: 300,
      replayed: true,
      omitted: ["rows"],
    });
    const text = renderResult("deletion_apply", small);
    expect(sizeOfText(text)).toBeLessThanOrEqual(6_000);
    expect(text).toContain(`${REPEATED}; ${ALSO}.`);
  });

  it("a repeated receipt cut by the budget keeps that a row's version is not known, and how many writes took effect", () => {
    const rows = many(RECEIPT["rows"] as R[], 200).map((r) => ({
      target: r["target"],
      result: "sources_changed",
      ver_unknown: true,
    }));
    const small = budgetFor("deletion_apply", 6_000).finish({
      ...RECEIPT,
      rows,
      rows_total: 200,
      now_effective: [],
      now_effective_total: 2,
      replayed: true,
      omitted: ["rows", "lists", "deleted_content"],
    });
    const text = renderResult("deletion_apply", small);
    expect(sizeOfText(text)).toBeLessThanOrEqual(6_000);
    expect((small["rows"] as R[]).length).toBeGreaterThan(0);
    for (const r of small["rows"] as R[]) expect(r["ver_unknown"]).toBe(true);
    expect(text).toContain("cannot tell its version after the deletion");
    expect(text).toContain("2 writes that were not in effect took effect");
    expect(text).toContain("it was also shortened to fit");
  });
});

describe("a refusal within the budget, as the text sent (05 §3 «Result budget»)", () => {
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const names = (n: number) =>
    Array.from({ length: n }, (_, i) => `ledger.table_${i}_${"x".repeat(40)}`);

  it("a small one as it is, its example included", () => {
    const text = renderError({
      code: "invalid_argument",
      reason: "malformed",
      param: "table",
      message: "m",
      example: { table: "ledger.expenses" },
    });
    expect(text).toContain("Example:");
    expect(text).not.toContain("too large to show here");
  });

  it("over it: the first line and the next step kept, the rest said to be left out", () => {
    const text = renderError({
      code: "unknown_table",
      message: "no such table",
      name: "ledger.nope",
      nearest: names(3_000),
      example: { table: "ledger.expenses" },
    });
    expect(bytes(text)).toBeLessThanOrEqual(BUDGET);
    const lines = text.split("\n");
    expect(lines.some((l) => l.startsWith("Refused: unknown_table"))).toBe(true);
    expect(text).toContain("The rest of this refusal is too large to show here.");
    expect(lines.at(-1)).toBe("Use slot_list to see the tables.");
  });
});

describe("the channels of linked tables over the budget: shortened, never refused (05 §3)", () => {
  const sample = SAMPLES["channels_tables"]?.result as R;
  const { registered: _, ...one } = (sample["tables"] as R[])[0] as R;
  /** A channel of `n` tables of `fields` fields each, every field with a long description. */
  const many = (n: number, fields: number): R => ({
    ...sample,
    tables: Array.from({ length: n }, (_, i) => ({
      ...one,
      table: `table_${i}`,
      target: `watch/table_${i}`,
      link: { provider: "channels", target: `watch/table_${i}` },
      fields: Array.from({ length: fields }, (_, k) => ({
        name: `field_${k}`,
        type: "text",
        description: "d".repeat(200),
        aliases: ["a".repeat(40)],
      })),
    })),
  });
  const shorten = (r: R) => {
    // The service takes no `fit` for channels: the result is measured once it is given.
    const out = budgetFor("channel_tables", BUDGET).finish(r);
    const text = renderResult("channel_tables", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(BUDGET);
    return { out, text };
  };

  it("one that fits is left as it is", () => {
    expect(budgetFor("channel_tables", BUDGET).finish(sample)).toBe(sample);
  });

  it("a little over: the fields' details go, every table and field name kept", () => {
    const { out, text } = shorten(many(12, 15));
    expect(out["omitted"]).toEqual(["field_details"]);
    expect(text).toContain("the fields' descriptions, aliases and values are left out");
    expect(text).toContain("table_11");
    expect(text).toContain("field_14");
    expect(text).not.toContain("d".repeat(200));
  });

  it("further over: the fields go; each table's link stays", () => {
    const { out, text } = shorten(many(60, 100));
    expect(out["omitted"]).toEqual(["field_details", "fields"]);
    expect(out["truncated"]).toBeUndefined();
    expect(text).toContain("the tables' fields are left out");
    expect(text).toContain("watch/table_59");
  });

  it("further over: a table already linked still says so, its fields gone", () => {
    const wide = many(60, 100);
    const tables = wide["tables"] as R[];
    tables[0] = { ...tables[0], registered: [{ slot: "health", table: "sleep" }] };
    const { out, text } = shorten(wide);
    expect(out["omitted"]).toEqual(["field_details", "fields"]);
    expect(text).toMatch(/already linked as .*health.*sleep/);
  });

  it("more tables than fit even so: the first that fit, counted, and where all of them are", () => {
    const { out, text } = shorten(many(2_000, 1));
    const cut = out["truncated"] as { shown: number; total: number };
    expect(cut.total).toBe(2_000);
    expect(cut.shown).toBeGreaterThan(0);
    expect(cut.shown).toBeLessThan(2_000);
    expect(text).toContain(`Showing ${cut.shown} of 2000 tables`);
    expect(text).toContain("GET /v1/channels/{channel}/tables");
  });

  it("the list of channels: their tables go first, then the channels past those that fit", () => {
    const list = SAMPLES["channels_list"]?.result as R;
    const c = (list["channels"] as R[])[0] as R;
    const wide = {
      channels: Array.from({ length: 100 }, (_, i) => ({
        ...c,
        channel: `ch_${i}`,
        tables: Array.from({ length: 30 }, (_, k) => `table_${"t".repeat(20)}_${k}`),
      })),
    };
    const b = budgetFor("channel_list", BUDGET);
    const out = b.finish(wide);
    const text = renderResult("channel_list", out);
    expect(sizeOfText(text)).toBeLessThanOrEqual(BUDGET);
    expect(out["omitted"]).toEqual(["tables"]);
    expect(text).toContain("each channel's tables are left out; channel_tables gives a channel's");
    expect(text).toContain("ch_99");
  });
});
