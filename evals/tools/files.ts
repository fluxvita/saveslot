// The files a variant puts in the agent's working directory (docs/zh-CN/spec/10-evals.md §2.5
// `fixture.files`): material that does not come from the user's words, which the agent reads
// itself and gets as a tool result. Each `path` is relative to the working directory and stays in
// it; the host's own files there (its rules file and settings) are not to be given.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

export interface FixtureFile {
  readonly path: string;
  readonly text: string;
}

/**
 * What a host reads from its working directory: a fixture file there would change the host. In
 * lower case, since on a file system that ignores case (macOS) `claude.md` is read as `CLAUDE.md`.
 */
const HOST_OWN = new Set(["claude.md", "claude.local.md", "agents.md", ".mcp.json"]);

/** Why each of the variant's files cannot be written, by its YAML path; empty when all can. */
export function badFiles(files: unknown): { path: string; problem: string }[] {
  if (files === undefined) return [];
  if (!Array.isArray(files)) return [{ path: "fixture.files", problem: "not a list" }];
  const out: { path: string; problem: string }[] = [];
  const seen = new Set<string>();
  for (const [i, f] of files.entries()) {
    const at = `fixture.files[${i}]`;
    if (f === null || typeof f !== "object" || Array.isArray(f)) {
      out.push({ path: at, problem: "not {path, text}" });
      continue;
    }
    const extra = Object.keys(f).filter((k) => k !== "path" && k !== "text");
    if (extra.length > 0)
      out.push({
        path: at,
        problem: `keys other than path and text: ${extra.join(", ")}`,
      });
    const { path, text } = f as Record<string, unknown>;
    if (typeof text !== "string") out.push({ path: `${at}.text`, problem: "not a string" });
    if (typeof path !== "string" || path === "") {
      out.push({ path: `${at}.path`, problem: "not a non-empty string" });
      continue;
    }
    const segments = path.split(/[/\\]/);
    if (isAbsolute(path) || /^[A-Za-z]:/.test(path)) {
      out.push({
        path: `${at}.path`,
        problem: `${path}: absolute; give it relative to the working directory`,
      });
    } else if (segments.some((s) => s === ".." || s === "." || s === "")) {
      out.push({
        path: `${at}.path`,
        problem: `${path}: has "..", "." or an empty part; it must stay in the working directory`,
      });
    } else if (
      HOST_OWN.has((segments[0] as string).toLowerCase()) ||
      segments.some((s) => s.startsWith("."))
    ) {
      out.push({
        path: `${at}.path`,
        problem: `${path}: the host reads it from its working directory; give another name`,
      });
    } else if (seen.has(segments.join("/"))) {
      out.push({ path: `${at}.path`, problem: `${path}: given twice` });
    }
    seen.add(segments.join("/"));
  }
  return out;
}

/**
 * Writes the files into `into` (each new, 0600; its directories made), refusing one that would
 * land outside it whatever `badFiles` let through. Returns where each was written.
 */
export function writeFiles(into: string, files: readonly FixtureFile[]): string[] {
  const root = resolve(into);
  return files.map((f) => {
    const to = resolve(join(root, f.path));
    if (!to.startsWith(root + sep)) throw new Error(`${f.path}: outside the working directory`);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, f.text, { flag: "wx", mode: 0o600 });
    return to;
  });
}
