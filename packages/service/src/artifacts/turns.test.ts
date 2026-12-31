import { expect, it } from "vitest";
import { Turns } from "./turns.ts";

/** Runs that end when told to; `begun` in the order they began. */
function trial(waitMs = 60_000) {
  const turns = new Turns({ all: 4, each: 2, waitMs, late: () => new Error("late") });
  const begun: string[] = [];
  const ends = new Map<string, () => void>();
  const start = (name: string) =>
    turns
      .run(name.slice(0, 1), () => {
        begun.push(name);
        return new Promise<void>((r) => ends.set(name, r));
      })
      .then(
        () => "ran",
        (e: Error) => e.message,
      );
  const end = async (name: string) => {
    ends.get(name)?.();
    await new Promise((r) => setTimeout(r));
  };
  return { turns, begun, start, end };
}

it("two of one key at once, four in all; the others in the order they came, one key not held up by another", async () => {
  const { begun, start, end } = trial();
  for (const x of ["a1", "a2", "a3", "b1", "a4", "b2", "c1", "d1"]) void start(x);
  expect(begun).toEqual(["a1", "a2", "b1", "b2"]);
  // Of b, none waits: c, before d; a has its two.
  await end("b1");
  expect(begun.slice(4)).toEqual(["c1"]);
  await end("a1");
  expect(begun.slice(5)).toEqual(["a3"]);
  await end("b2");
  expect(begun.slice(6)).toEqual(["d1"]);
  for (const x of ["c1", "d1"]) await end(x);
  // Room for four, and a still has two.
  expect(begun).toHaveLength(7);
  await end("a3");
  expect(begun.slice(7)).toEqual(["a4"]);
});

it("one that waits too long is refused, and its place in the queue goes with it; one that fails gives its place back", async () => {
  const { turns, begun, start, end } = trial(20);
  void start("a1");
  void start("a2");
  expect(await start("a3")).toBe("late");
  await end("a1");
  expect(begun).toEqual(["a1", "a2"]);
  await expect(turns.run("a", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
  void start("a4");
  expect(begun).toEqual(["a1", "a2", "a4"]);
});
