// Loads a module whose name is put together.
import { expect, it } from "vitest";

it("loads", async () => {
  const name = "program";
  expect((await import(`./${name}.ts`)).started).toBe(true);
});
