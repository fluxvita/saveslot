// The document checked without the kernel, and its base tables compiled. The compilation rules
// themselves are tested through the kernel's compileNewSlot (kernel/src/schema/validate.test.ts,
// compile.test.ts), which calls these. Fictional names.

import type { FieldId, TableId } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { fold } from "../fold.ts";
import { checkNewSlotDocument, compileTable, type Ids } from "./compile-base.ts";
import type { DocTable } from "./model.ts";

const trips = () => ({
  slot: "travel",
  base_version: null,
  timezone: "Europe/Berlin",
  tables: [
    {
      name: "trips",
      kind: "base",
      description: "one row per trip",
      time: { type: "event", field: "day" },
      fields: [
        { name: "day", type: "date", required: true, description: "the day" },
        { name: "fare", type: "quantity", description: "what it cost", unit: "EUR" },
        { name: "km", type: "decimal", description: "how far" },
      ],
    },
  ],
});

describe("checkNewSlotDocument", () => {
  it("refuses a document that is not an object as malformed", () => {
    expect(checkNewSlotDocument([], [])).toEqual({
      ok: false,
      error: { code: "invalid_argument", reason: "malformed", param: "" },
    });
  });

  it("collects the compilation rules' findings", () => {
    const doc = trips();
    (doc.tables[0]?.fields[1] as { unit: string }).unit = "parsec-ish";
    (doc.tables[0]?.fields[2] as { type: string }).type = "float";
    const r = checkNewSlotDocument(doc, []);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("validation_failed");
    const codes = r.error.code === "validation_failed" ? r.error.details.map((d) => d.code) : [];
    expect(codes).toEqual(expect.arrayContaining(["unit_unknown", "unknown_type"]));
  });

  it("reports a key v1 does not support before something not compiled yet", () => {
    const doc = { ...trips(), base_version: 3, extends: "travel_base" };
    expect(checkNewSlotDocument(doc, [])).toEqual({
      ok: false,
      error: { code: "not_in_this_version", param: "extends" },
    });
    expect(checkNewSlotDocument({ ...trips(), base_version: 3 }, [])).toEqual({
      ok: false,
      error: { code: "not_implemented", what: "a draft changing a slot", param: "base_version" },
    });
  });

  it("refuses a slot name the tenant has, without ASCII case", () => {
    expect(checkNewSlotDocument(trips(), ["Travel"])).toEqual({
      ok: false,
      error: { code: "validation_failed", details: [{ path: "slot", code: "duplicate_name" }] },
    });
  });

  it("gives the read document, whose base tables compile with the defaults", () => {
    const r = checkNewSlotDocument(trips(), []);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const t = r.doc.tables[0] as DocTable;
    const fields = new Map(t.fields.map((f, i): [string, FieldId] => [fold(f.name), `f${i + 1}`]));
    const ids: Ids = {
      table: new Map([[t, "t7" as TableId]]),
      field: (_, name) => fields.get(fold(name)) as FieldId,
    };
    const compiled = compileTable(t, r.doc, ids);
    expect(compiled).toMatchObject({
      id: "t7",
      name: "trips",
      kind: "base",
      time: { type: "event", field: "f1" },
      physical: { table: "t_t7_v1" },
    });
    expect(compiled.fields[1]).toMatchObject({
      type: "quantity",
      unit: { code: "EUR" },
      precision: { scale: 2, rounding: "half_up" },
    });
    expect(compiled.fields[2]).toMatchObject({
      type: "decimal",
      precision: { scale: 6, rounding: "half_up" },
    });
  });
});
