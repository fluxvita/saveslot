import { describe, expect, it } from "vitest";
import { RequestGate } from "./request-gate.ts";

describe("RequestGate", () => {
  it("aborts in-flight requests and rejects late completions when switching route IDs", () => {
    const gate = new RequestGate();
    const firstReq = gate.start("sl_1");
    expect(firstReq.signal.aborted).toBe(false);
    expect(firstReq.isCurrent()).toBe(true);

    // Navigate to another route ID while the previous request is still in flight.
    gate.setScope("sl_2");
    expect(firstReq.signal.aborted).toBe(true);
    expect(firstReq.isCurrent()).toBe(false);

    // Starting the next route's request stays current while the first stays rejected.
    const secondReq = gate.start("sl_2");
    expect(secondReq.signal.aborted).toBe(false);
    expect(secondReq.isCurrent()).toBe(true);
    expect(firstReq.isCurrent()).toBe(false);
  });

  it("supersedes earlier requests on the same scope and aborts cleanly on unmount", () => {
    const gate = new RequestGate();
    const first = gate.start("sl_1/t1");
    const second = gate.start("sl_1/t1");
    expect(first.signal.aborted).toBe(true);
    expect(first.isCurrent()).toBe(false);
    expect(second.signal.aborted).toBe(false);
    expect(second.isCurrent()).toBe(true);

    gate.abort();
    expect(second.signal.aborted).toBe(true);
    expect(second.isCurrent()).toBe(false);
  });
});
