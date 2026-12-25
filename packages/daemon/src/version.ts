import { readFileSync } from "node:fs";

/** This package's version: what `GET /health` reports and `saveslot start` compares. */
export function daemonVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  };
  return pkg.version;
}
