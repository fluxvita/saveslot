// The text of the Artifact reads (06-cli §4, the `saveslot artifact` rows): the block catalog, the
// list, one Artifact with its revisions, its Spec source and an evaluation's queries, and its
// health. What the service stores from a caller (a title, a revision's note, the Spec source, a
// problem's path, a query's values) goes inside the boundary, whatever it looks like; IDs,
// revision tokens, names, numbers, moments and codes of a known set stand outside only once
// checked by their shape (./text.ts).

import {
  ARTIFACT_HEALTH,
  type ArtifactCatalogResult,
  type ArtifactGetResult,
  type ArtifactHealthResult,
  type ArtifactListResult,
  BLOCK_SHAPES,
  ERROR_CODES,
  VALIDATION_DETAIL_CODES,
} from "@fluxvita/saveslot-client";
import { pageOf, rowsTable } from "./reads.ts";
import { warningsAndNotices } from "./results.ts";
import {
  code,
  join,
  type Line,
  name,
  num,
  type Part,
  revToken,
  t,
  time,
  untrusted,
} from "./text.ts";
import { actorOf, arr, count, idOf, isObj, obj, type R, str } from "./values.ts";

const HEALTH: ReadonlySet<string> = new Set(ARTIFACT_HEALTH);
const SHAPES: ReadonlySet<string> = new Set(BLOCK_SHAPES);
const PROBLEM_CODES: ReadonlySet<string> = new Set<string>([
  ...ERROR_CODES,
  ...VALIDATION_DETAIL_CODES,
]);
const QUERY_STATUSES: ReadonlySet<string> = new Set(["ok", "failed", "skipped", "source_removed"]);

const healthOf = (x: unknown): Part => code(String(x ?? ""), HEALTH);
const tokenOf = (x: unknown): Part => revToken(String(x ?? ""));

/** A JSON value as text, a line each, every line inside: the Spec source, a block's schema. */
const jsonLines = (v: unknown): Line[] =>
  JSON.stringify(v, null, 2)
    .split("\n")
    .map((l) => [untrusted(l)]);

/** `saveslot artifact blocks [<block type>]`: a line per kind; with a type, its schema and example. */
export function artifactBlocks(r: ArtifactCatalogResult, oneType: boolean): Line[] {
  const blocks = arr(r.blocks).map(obj);
  if (oneType) {
    const b = blocks[0] ?? {};
    return [
      t`${name(String(b["type"] ?? ""))} (${code(String(b["shape"] ?? ""), SHAPES)}) ${untrusted(String(b["summary"] ?? ""))}`,
      ...(b["schema"] !== undefined ? [t`schema:`, ...jsonLines(b["schema"])] : []),
      ...(b["example"] !== undefined ? [t`example:`, ...jsonLines(b["example"])] : []),
      ...warningsAndNotices(r),
    ];
  }
  return [
    t`Spec version ${count(r.spec_version)} · ${num(blocks.length)} kinds of block`,
    ...blocks.map(
      (b) =>
        t`${name(String(b["type"] ?? ""))} (${code(String(b["shape"] ?? ""), SHAPES)}) ${untrusted(String(b["summary"] ?? ""))}`,
    ),
    ...arr(r.patterns)
      .map(obj)
      .map(
        (p) =>
          t`pattern ${untrusted(String(p["name"] ?? ""))}: ${untrusted(String(p["summary"] ?? ""))} (${join(
            arr(p["blocks"]).map((x) => [name(String(x))]),
            t`, `,
          )})`,
      ),
    ...arr(r.guidance).map((g) => t`- ${untrusted(String(g))}`),
    ...warningsAndNotices(r),
  ];
}

/** An Artifact's summary on one line: ID, title, slot, revision, health. */
function summaryLine(a: R): Line {
  return t`${idOf(a["id"])} ${untrusted(String(a["title"] ?? ""))} · slot ${idOf(a["slot"])} · rev ${count(a["rev"])} (${tokenOf(a["rev_token"])}) · ${healthOf(a["health"])}`;
}

/** `saveslot artifact list`: one line per Artifact, the page. */
export function artifactList(r: ArtifactListResult): Line[] {
  const all = arr(r.artifacts).map(obj);
  return [
    t`${num(all.length)} Artifacts`,
    ...all.map(summaryLine),
    ...pageOf(r as unknown as R, all.length, () => t`Artifacts`),
    ...warningsAndNotices(r),
  ];
}

/** A problem of a health check: its path, code and the blocks it touches. */
function problemLine(x: unknown): Line {
  const p = obj(x);
  const reason = str(p["sql_reason"]);
  const blocks = arr(p["blocks"]).map((b) => [untrusted(String(b))]);
  return t`- ${untrusted(String(p["path"] ?? ""))}: ${code(String(p["code"] ?? ""), PROBLEM_CODES)}${
    reason !== undefined ? t` (${untrusted(reason)})` : []
  }${blocks.length > 0 ? t` · blocks ${join(blocks, t`, `)}` : []}`;
}

/** An evaluation's queries, each as `saveslot record sql` writes its rows, or why it has none. */
function evaluationLines(x: unknown): Line[] {
  const e = obj(x);
  const params = Object.entries(obj(e["params"])).map(([k, v]) => {
    const p = obj(v);
    const value =
      p["kind"] === "date_range"
        ? t`${untrusted(String(p["from"] ?? ""))}..${untrusted(String(p["to"] ?? ""))}${
            p["preset"] !== undefined ? t` (${untrusted(String(p["preset"]))})` : []
          }`
        : [untrusted(String(p["value"] ?? ""))];
    return t`${name(k)} = ${value}`;
  });
  const out: Line[] = [
    t`evaluated rev ${count(e["rev"])} at ${time(String(e["at"] ?? ""))} · schema v${count(e["sv"])}`,
    ...(params.length > 0 ? [t`parameters: ${join(params, t`, `)}`] : []),
  ];
  for (const [q, v] of Object.entries(obj(e["queries"]))) {
    const o = obj(v);
    const status = String(o["status"] ?? "");
    out.push(t`query ${name(q)}: ${code(status, QUERY_STATUSES)}`);
    if (status === "ok") {
      const rows = arr(o["rows"]);
      out.push(t`${num(rows.length)} rows${o["truncated"] === true ? t` (truncated)` : []}`);
      out.push(...rowsTable(o["columns"], o["rows"], o["marks_summary"]));
    } else if (status === "failed") {
      const err = obj(o["error"]);
      const reason = str(err["reason"]);
      out.push(
        t`  ${code(String(err["code"] ?? ""), PROBLEM_CODES)}${reason !== undefined ? t` (${untrusted(reason)})` : []}`,
      );
    }
  }
  return out;
}

/**
 * `saveslot artifact get <ar_…>`: the summary with its revision token, the revisions, the Spec
 * source as stored; with `--eval`, each query's result; with a check, its health and problems.
 */
export function artifactGot(r: ArtifactGetResult): Line[] {
  const a = obj(r.artifact);
  const revisions = arr(r.revisions).map(obj);
  const link = str(a["link"]);
  return [
    summaryLine(a),
    t`updated ${time(String(a["updated_at"] ?? ""))} by ${actorOf(a["updated_by"])}`,
    ...(link !== undefined ? [t`link ${untrusted(link)}`] : []),
    t`revisions (newest first):`,
    ...revisions.map((v) => {
      const note = str(v["note"]);
      return t`  rev ${count(v["rev"])} (${tokenOf(v["rev_token"])}) ${time(String(v["at"] ?? ""))} ${actorOf(v["actor"])}${
        note !== undefined ? t` · ${untrusted(note)}` : []
      }`;
    }),
    ...pageOf(r as unknown as R, revisions.length, () => t`revisions`),
    t`Spec:`,
    ...jsonLines(r.spec),
    ...(isObj(r.evaluation) ? evaluationLines(r.evaluation) : []),
    ...(r.health !== undefined
      ? [t`health ${healthOf(r.health)}`, ...arr(r.problems).map(problemLine)]
      : []),
    ...warningsAndNotices(r),
  ];
}

/** `saveslot artifact health <ar_…>`: the state, and each problem. */
export function artifactHealth(r: ArtifactHealthResult): Line[] {
  const problems = arr(r.problems);
  return [
    t`health ${healthOf(r.health)}${problems.length > 0 ? t` · ${num(problems.length)} problems` : []}`,
    ...problems.map(problemLine),
    ...warningsAndNotices(r),
  ];
}
