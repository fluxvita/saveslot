// A Spec's strings MCP shows in part, and a change handing one back as shown (05-surfaces §3
// «Writing such a value back»). Fictional data.

import { ContractError } from "@fluxvita/saveslot-service";
import { describe, expect, it } from "vitest";
import { cutBack } from "./handler.ts";
import { handedBackCut, shownInPart } from "./spec-shown.ts";
import { SHOWN_CHARS } from "./text.ts";

const long = "a".repeat(SHOWN_CHARS + 500);
const cut = long.slice(0, SHOWN_CHARS);
const base = {
  title: "t",
  queries: { q: { sql: long } },
  blocks: [{ id: "b", type: "text", body: "short" }],
};

describe("a Spec's strings shown in part", () => {
  it("those longer than shown, by the part shown, with where and how long; not those as long as shown", () => {
    const m = shownInPart({ ...base, x: "b".repeat(SHOWN_CHARS) });
    expect([...m.keys()]).toEqual([cut]);
    expect(m.get(cut)).toEqual({ path: "/queries/q/sql", length: SHOWN_CHARS + 500 });
  });

  it("a key longer than shown too", () => {
    expect(shownInPart({ [long]: 1 }).get(cut)?.path).toBe(`/${long}`);
  });
});

describe("a change handing one back cut", () => {
  it("a whole Spec with the shown part in its place: refused, its place named", () => {
    expect(handedBackCut(base, { spec: { ...base, queries: { q: { sql: cut } } } })).toEqual({
      path: "/queries/q/sql",
      length: SHOWN_CHARS + 500,
      param: "spec/queries/q/sql",
    });
  });

  it("in another place, another key, or a key: refused all the same", () => {
    expect(handedBackCut(base, { spec: { ...base, queries: { r: { sql: cut } } } })?.param).toBe(
      "spec/queries/r/sql",
    );
    expect(
      handedBackCut(base, { spec: { ...base, blocks: [{ id: "b", type: "text", body: cut }] } })
        ?.param,
    ).toBe("spec/blocks/0/body");
    expect(handedBackCut(base, { spec: { [cut]: 1 } })?.param).toBe(`spec/${cut}`);
  });

  it("the whole string, or one changed within the part shown: not told (05 §3)", () => {
    expect(handedBackCut(base, { spec: base })).toBeUndefined();
    expect(
      handedBackCut(base, { spec: { ...base, queries: { q: { sql: `${cut.slice(1)}b` } } } }),
    ).toBeUndefined();
  });

  it("a patch: its values only, each op's own place", () => {
    expect(
      handedBackCut(base, {
        patch: [
          { op: "replace", path: "/title", value: "u" },
          { op: "add", path: "/queries/r", value: { sql: cut } },
        ],
      }),
    ).toEqual({ path: "/queries/q/sql", length: SHOWN_CHARS + 500, param: "patch/1/value/sql" });
    expect(
      handedBackCut(base, { patch: [{ op: "replace", path: "/queries/q/sql", value: cut }] })
        ?.param,
    ).toBe("patch/0/value");
    // A path or a test's value that is not a string of the Spec, and no value: nothing.
    expect(
      handedBackCut(base, {
        patch: [
          { op: "remove", path: "/blocks/0" },
          { op: "move", from: "/title", path: "/x" },
        ],
      }),
    ).toBeUndefined();
  });

  it("a base with nothing shown in part: nothing to tell", () => {
    expect(handedBackCut({ title: "t" }, { spec: { title: cut } })).toBeUndefined();
  });
});

describe("the base read for the check (handler's cutBack)", () => {
  const params = { artifact: "ar_0123456789ABCDEF", base_rev: "2.0", spec: { title: cut } };
  const failing = (code: string) => async () => {
    throw new ContractError(code as never, "refused", {} as never);
  };

  it("the base read: a string handed back cut is told", async () => {
    expect(await cutBack(params, async () => ({ spec: base }))).toMatchObject({
      path: "/queries/q/sql",
    });
  });

  it.each(["not_found", "artifact_outdated"])(
    "the base not there (%s): not told here, the update itself answers it",
    async (code) => {
      expect(await cutBack(params, failing(code))).toBeUndefined();
    },
  );

  // What the update refuses before it reads any Spec is its own answer, not partially_shown.
  it("an update the operation refuses first: not told here (both spec and patch, a base_rev of another form or not current)", async () => {
    const read = async () => ({ spec: base, artifact: { rev_token: "2.0" } });
    expect(await cutBack(params, read)).toMatchObject({ path: "/queries/q/sql" });
    expect(await cutBack({ ...params, patch: [] }, read)).toBeUndefined();
    expect(await cutBack({ ...params, spec: undefined }, read)).toBeUndefined();
    expect(await cutBack({ ...params, base_rev: "2" }, read)).toBeUndefined();
    expect(await cutBack({ ...params, base_rev: 2 }, read)).toBeUndefined();
    // A revision past the safe integers is never read (as another, rounded `rev`).
    const reads: number[] = [];
    const counted = async (rev: number) => (reads.push(rev), read());
    expect(
      await cutBack({ ...params, base_rev: "99999999999999999999.0" }, counted),
    ).toBeUndefined();
    expect(await cutBack({ ...params, base_rev: "9007199254740992.0" }, counted)).toBeUndefined();
    expect(reads).toEqual([]);
    // Another restore count, or an older revision: artifact_outdated is the update's.
    expect(
      await cutBack(params, async () => ({ spec: base, artifact: { rev_token: "2.1" } })),
    ).toBeUndefined();
    expect(
      await cutBack(params, async () => ({ spec: base, artifact: { rev_token: "3.0" } })),
    ).toBeUndefined();
    // A restore count written with a leading zero is the operation's form too.
    expect(
      await cutBack({ ...params, base_rev: "2.00" }, async () => ({
        spec: base,
        artifact: { rev_token: "2.00" },
      })),
    ).toMatchObject({ path: "/queries/q/sql" });
  });

  it.each(["unavailable", "rate_limited", "internal", "insufficient_scope"])(
    "any other refusal of the read (%s) is the update's refusal: never skipped",
    async (code) => {
      await expect(cutBack(params, failing(code))).rejects.toMatchObject({ code });
    },
  );
});
