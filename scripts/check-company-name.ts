// Checks that every tracked text file writes the company as on its certificate of incorporation:
// FluxVita Corporation, with a capital V. Business verification on agent platforms compares the name
// in the license, the notices and the policies with the registration documents.
//
// Usage: node scripts/check-company-name.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { trackedFiles } from "./check-forbidden-terms.ts";

const NAME = "FluxVita Corp";
const ANY_CASE = /fluxvita\s+corp/gi;

/** The numbers (from 1) of the lines of a text that write the company name another way. */
export function misnamedLines(text: string): number[] {
  const out: number[] = [];
  text.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(ANY_CASE)) {
      if (m[0] !== NAME) {
        out.push(i + 1);
        return;
      }
    }
  });
  return out;
}

/** "path:line" for each misnamed line in the tracked text files of the repository at `root`. */
export function checkCompanyName(root: string): { hits: string[]; files: number } {
  const hits: string[] = [];
  let files = 0;
  for (const file of trackedFiles(root)) {
    let buf: Buffer;
    try {
      buf = readFileSync(join(root, file));
    } catch {
      // Tracked but not in the working tree (deleted and not yet committed), or a directory link.
      continue;
    }
    if (buf.subarray(0, 8000).includes(0)) continue;
    files++;
    for (const line of misnamedLines(buf.toString("utf8"))) hits.push(`${file}:${line}`);
  }
  return { hits, files };
}

if (import.meta.main) {
  const { hits, files } = checkCompanyName(process.cwd());
  for (const h of hits) console.error(`${h}: the company name written another way`);
  if (hits.length > 0) {
    console.error(
      `\n${hits.length} line(s) write the company name another way. Write it FluxVita Corporation, with a capital V, as on its certificate of incorporation.`,
    );
    process.exit(1);
  }
  console.log(`Company name OK: ${files} tracked text files, all write FluxVita Corporation.`);
}
