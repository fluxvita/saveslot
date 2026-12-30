// What the sandboxed page and the relay page hand each other in the fragment (./address.ts).

import { expect, it } from "vitest";
import { type Fragment, readFragment, relayAddress, sandboxAddress, shareOf } from "./address.ts";

const hashOf = (address: string) => new URL(address, "https://view.example").hash;

it.each<Fragment>([
  {},
  { opened: { token: "abc-_9" } },
  { opened: { share: "sh_1" }, view: "k1.x.y" },
  {
    opened: { token: "t" },
    chosen: { kind: "a&b=c #%", period: { from: "2026-12-01", to: "2026-12-02" } },
  },
])("read back as it was written: %j", (f) => {
  expect(readFragment(hashOf(sandboxAddress(f)))).toEqual(f);
});

it("each goes to the other's fixed address, whatever the fragment holds", () => {
  const f = readFragment("#t=//elsewhere.example&next=https://elsewhere.example&p=[1]");
  expect(f).toEqual({ opened: { token: "//elsewhere.example" } });
  expect(new URL(relayAddress(f), "https://view.example").pathname).toBe("/shared/open");
  expect(new URL(sandboxAddress(f), "https://view.example").origin).toBe("https://view.example");
});

it("what does not decode is nothing", () => {
  expect(readFragment("#p=%7B&t=")).toEqual({});
  expect(readFragment("")).toEqual({});
});

it("the share of a credential, for the address that stays; none of what is no credential", () => {
  const body = btoa(JSON.stringify(["sh_1", "u_1", "ab??>>", "2026-12-12T18:30:00.000Z"]))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  expect(shareOf(`k1.${body}.mac`)).toBe("sh_1");
  for (const v of ["", "k1", "k1.%%.mac", `k1.${btoa("{}")}.mac`, `k1.${btoa("[7]")}.mac`])
    expect(shareOf(v)).toBeUndefined();
});
