// The package as published exports the entries of the repository's `exports` without their `source`
// condition: `src/` is not in the package, and a host whose bundler takes a `source` condition
// would be sent there.

import { expect, it } from "vitest";
import pkg from "../package.json" with { type: "json" };

it("publishConfig.exports is exports without `source`", () => {
  const published = Object.fromEntries(
    Object.entries(pkg.exports).map(([entry, conditions]) => [
      entry,
      Object.fromEntries(Object.entries(conditions).filter(([c]) => c !== "source")),
    ]),
  );
  expect(pkg.publishConfig.exports).toEqual(published);
});
