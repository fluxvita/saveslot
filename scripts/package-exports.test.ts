// What the published packages give (package.json `exports`): nothing made for tests alone, which is
// named `...ForTests`. Such a thing can lift what a release refuses, or write past the log. It goes
// in the package's ./testing, an entry with a source and no built file, so that an installed
// package has none of it.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";

const packages = fileURLToPath(new URL("../packages", import.meta.url));
interface Entry {
  readonly source?: string;
  readonly default?: string;
}
const entries = readdirSync(packages).flatMap((dir) => {
  const file = join(packages, dir, "package.json");
  if (!existsSync(file)) return [];
  const p = JSON.parse(readFileSync(file, "utf8")) as {
    name: string;
    private?: boolean;
    exports?: Record<string, Entry | string>;
  };
  if (p.private === true) return [];
  return Object.entries(p.exports ?? {}).flatMap(([entry, x]) =>
    typeof x === "string" || x.source === undefined || !/\.tsx?$/.test(x.source)
      ? []
      : [{ name: join(p.name, entry), source: join(packages, dir, x.source), built: x.default }],
  );
});
const forTests = async (source: string) =>
  Object.keys(await import(pathToFileURL(source).href)).filter((n) => n.endsWith("ForTests"));

it.each(entries.filter((x) => x.built !== undefined))(
  "$name has nothing for tests alone",
  async ({ source }) => {
    expect(await forTests(source)).toEqual([]);
  },
  120_000,
);

it("sees them where they are, in an entry with no built file", async () => {
  const testing = entries.find((x) => x.name === "@fluxvita/saveslot-kernel/testing");
  expect(testing?.built).toBeUndefined();
  expect(await forTests(testing?.source as string)).toEqual(
    expect.arrayContaining(["filledRowsForTests", "writeChangeForTests"]),
  );
}, 120_000);
