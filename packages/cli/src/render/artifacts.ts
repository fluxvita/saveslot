// The text of the Artifact reads (06-cli §4, the `saveslot artifact` rows): the block catalog, the
// list, one Artifact with its revisions, its Spec source and an evaluation's queries, and its
// health. What the service stores from a caller (a title, a revision's note, the Spec source, a
// problem's path, a query's values) goes inside the boundary, whatever it looks like; IDs,
// revision tokens, names, numbers, moments and codes of a known set stand outside only once
// checked by their shape (./text.ts).

import {
  ARTIFACT_HEALTH,
  type ArtifactCatalogResult,
  type ArtifactDeleteResult,
  type ArtifactGetResult,
  type ArtifactHealthResult,
  type ArtifactListResult,
  type ArtifactWriteResult,
  BLOCK_SHAPES,
  ERROR_CODES,
  ERROR_REASONS,
  SQL_REASONS,
  VALIDATION_DETAIL_CODES,
} from "@fluxvita/saveslot-client";
import { linkedOf, pageOf, rowsTable } from "./reads.ts";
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
import { actorOf, arr, count, idOf, isObj, obj, type R, rowCount, str } from "./values.ts";

const HEALTH: ReadonlySet<string> = new Set(ARTIFACT_HEALTH);
const SHAPES: ReadonlySet<string> = new Set(BLOCK_SHAPES);
const PROBLEM_CODES: ReadonlySet<string> = new Set<string>([
  ...ERROR_CODES,
  ...VALIDATION_DETAIL_CODES,
]);
const QUERY_STATUSES: ReadonlySet<string> = new Set(["ok", "failed", "skipped", "source_removed"]);
/** Why a query of the Spec was refused, or `timeout` (04-contract-types §9): saveslot's own codes. */
const SQL_REASON: ReadonlySet<string> = new Set<string>([...SQL_REASONS, "timeout"]);

const UNAVAILABLE_REASON: ReadonlySet<string> = new Set<string>(ERROR_REASONS.unavailable);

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
    // The version as a Spec writes it (#1049), not the number alone.
    t`"spec_version": ${count(r.spec_version)} · ${num(blocks.length)} kinds of block`,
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
  return t`${idOf(a["id"])} ${untrusted(String(a["title"] ?? ""))} · slot ${slotNamed(a)} · rev ${count(a["rev"])} (${tokenOf(a["rev_token"])}) · ${healthOf(a["health"])}`;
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
  const why = str(p["reason"]);
  const blocks = arr(p["blocks"]).map((b) => [untrusted(String(b))]);
  return t`- ${untrusted(String(p["path"] ?? ""))}: ${code(String(p["code"] ?? ""), PROBLEM_CODES)}${
    reason !== undefined ? t` (${code(reason, SQL_REASON)})` : []
  }${why !== undefined ? t` (${code(why, UNAVAILABLE_REASON)})` : []}${
    p["retry_after"] !== undefined
      ? t` · for the moment only: check again later, nothing to repair`
      : []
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
      out.push(t`${rowCount(rows.length)}${o["truncated"] === true ? t` (truncated)` : []}`);
      out.push(...arr(o["linked"]).flatMap((l) => linkedOf(l, "sql")));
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

/** How a surface is served: by the local service, which gives an Artifact no link. */
export interface ArtifactPlace {
  readonly local: boolean;
}

/**
 * Where an Artifact is opened: its link; with none in local mode, `saveslot open /artifacts/{id}`
 * in its place (13-web-viewer/01-origins §2); else nothing.
 */
function openLines(a: Record<string, unknown>, o: ArtifactPlace): Line[] {
  const link = str(a["link"]);
  if (link !== undefined) return [t`link ${untrusted(link)}`];
  return o.local ? [t`saveslot open /artifacts/${idOf(a["id"])}`] : [];
}

/**
 * `saveslot artifact get <ar_…>`: the summary with its revision token, the revisions, the Spec
 * source as stored; with `--eval`, each query's result; with a check, its health and problems.
 */
export function artifactGot(
  r: ArtifactGetResult,
  o: ArtifactPlace = { local: false },
  /** The revision --rev asked for: which revision's Spec this is (else the current). */
  asked?: number,
): Line[] {
  const a = obj(r.artifact);
  const specRev = asked ?? a["rev"];
  const revisions = arr(r.revisions).map(obj);
  return [
    summaryLine(a),
    t`updated ${time(String(a["updated_at"] ?? ""))} by ${actorOf(a["updated_by"])}`,
    ...openLines(a, o),
    t`revisions (newest first):`,
    ...revisions.map((v) => {
      const note = str(v["note"]);
      return t`  rev ${count(v["rev"])} (${tokenOf(v["rev_token"])}) ${time(String(v["at"] ?? ""))} ${actorOf(v["actor"])}${
        note !== undefined ? t` · ${untrusted(note)}` : []
      }`;
    }),
    ...pageOf(r as unknown as R, revisions.length, () => t`revisions`),
    t`Spec of rev ${count(specRev)}${specRev === a["rev"] ? t` (the current)` : []}:`,
    ...jsonLines(r.spec),
    ...(isObj(r.evaluation) ? evaluationLines(r.evaluation) : []),
    ...(r.health !== undefined
      ? // The check is of the current revision, whichever revision's Spec --rev showed.
        [
          t`health of the current revision ${healthOf(r.health)}`,
          ...arr(r.problems).map(problemLine),
        ]
      : []),
    ...warningsAndNotices(r),
  ];
}

/** `saveslot artifact health <ar_…>`: the state, and each problem. */
export function artifactHealth(r: ArtifactHealthResult): Line[] {
  const problems = arr(r.problems);
  return [
    t`health ${healthOf(r.health)}${problems.length > 0 ? t` · ${num(problems.length)} ${problems.length === 1 ? t`problem` : t`problems`}` : []}`,
    ...problems.map(problemLine),
    ...warningsAndNotices(r),
  ];
}

/**
 * The receipt of `artifact create`, `update` and `restore`: the revision this request made and its
 * token (the next change's `--base-rev`), where to open it (`openLines`), the warnings. A replay of
 * an Artifact deleted since has its ID and revision only.
 */
export function artifactWritten(
  r: ArtifactWriteResult,
  o: ArtifactPlace = { local: false },
): Line[] {
  const a = obj(r.artifact);
  const title = str(a["title"]);
  // A replay is rebuilt from the Artifact as it is now: the revision the request saved, and the
  // current one with its token, apart, when they differ (04-contract §18 «Writes»).
  const moved = r.replayed === true && a["rev"] !== undefined && a["rev"] !== r.rev;
  return [
    ...(r.replayed === true
      ? [t`This request was made already: its receipt again; nothing new was saved`]
      : []),
    moved
      ? t`Saved ${idOf(a["id"])}${title !== undefined ? t` ${untrusted(title)}` : []}, revision ${count(r.rev)}; it is now at revision ${count(a["rev"])} (revision token ${tokenOf(a["rev_token"])})`
      : t`Saved ${idOf(a["id"])}${title !== undefined ? t` ${untrusted(title)}` : []}, revision ${count(r.rev)} (revision token ${tokenOf(a["rev_token"])})`,
    ...(title !== undefined ? openLines(a, o) : []),
    ...warningsAndNotices(r),
  ];
}

/** An Artifact's slot (04-contract-types §10.1): its name and ID, only its ID once it is removed. */
const slotNamed = (a: R): Part[] =>
  typeof a["slot_name"] === "string"
    ? t`${name(a["slot_name"])} (${idOf(a["slot"])})`
    : t`${idOf(a["slot"])}`;

/** What `artifact delete` shows before it asks (06 §4): the Artifact, its revisions, the slot untouched. */
export function artifactDeletePreview(a: R, revisions: number, given?: string): Line[] {
  return [
    t`Will delete ${idOf(a["id"])} ${untrusted(String(a["title"] ?? ""))} (current revision ${count(a["rev"])}, token ${tokenOf(a["rev_token"])}) and ${revisions === 1 ? t`its one revision` : t`all its ${num(revisions)} revisions`}; this cannot be undone`,
    t`The data in slot ${slotNamed(a)} is not touched`,
    // The token the deletion carries is not the current one: the service will refuse it, so it is
    // said before the user answers rather than after (12-artifacts/04-lifecycle §1).
    ...(given !== undefined && given !== a["rev_token"]
      ? [
          t`--base-rev ${tokenOf(given)} is not its current revision token ${tokenOf(a["rev_token"])}: the service will refuse the deletion (artifact_outdated)`,
        ]
      : []),
  ];
}

/** The receipt of `artifact delete`: what was deleted, the slot untouched; a replay has no title. */
export function artifactDeleted(r: ArtifactDeleteResult): Line[] {
  const a = obj(r.artifact);
  const title = str(a["title"]);
  return [
    ...(r.replayed === true
      ? [t`This deletion was made already: its receipt again; nothing new was deleted`]
      : []),
    t`Deleted ${idOf(a["id"])}${title !== undefined ? t` ${untrusted(title)}` : []} and ${r.revisions === 1 ? t`its one revision` : t`its ${count(r.revisions)} revisions`}; the data in its slot was not touched`,
    ...warningsAndNotices(r),
  ];
}

/** After an Artifact a deletion touches: who else can see it now, if anyone. */
export const sharedWith = (a: R): Part[] => {
  const n = a["shared_with"];
  return [
    ...(n === undefined
      ? []
      : t` · shared with ${count(n)} ${n === 1 ? t`other account` : t`other accounts`}`),
    ...(a["public"] === true ? t` · public: anyone with its link can see it` : []),
  ];
};

/**
 * The Artifacts that reference a slot, where a removal or a deletion touches it (06 §4 `slot
 * remove`, §5.3): ID and title, each on a line, after `lead`.
 */
export function artifactsReferencing(lead: Line, all: readonly unknown[]): Line[] {
  if (all.length === 0) return [];
  return [
    lead,
    ...all.map((x) => {
      const a = obj(x);
      return t`  ${idOf(a["id"])} ${untrusted(String(a["title"] ?? ""))}${sharedWith(a)}`;
    }),
  ];
}
