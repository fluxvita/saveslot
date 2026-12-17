// The checks a Spec passes before any query runs: step 1, the structure, and step 2, the
// references (01-spec-format «Validation»). Each step reports every violation it finds; when
// step 1 finds one, step 2 is not taken. Steps 3 (the trial run) and 4 (the bindings) need the
// referenced slot and are the service's.

import * as z from "zod";
import { pointer, type SpecDetail } from "./details.ts";
import {
  ArtifactSpec,
  type ArtifactSpec as ArtifactSpecType,
  BLOCKS,
  BLOCKS_MAX,
  BLOCKS_MIN,
  type BlockType,
  BODY_BLOCKS,
  ChoiceParam,
  choiceValueOk,
  DATA_BLOCKS,
  DateRangeParam,
  type IssueParams,
  NAME,
  PARAMS_MAX,
  ParamArg,
  PRESETS_MAX,
  QUERIES_MAX,
  QUERIES_MIN,
  QueryDecl,
  SpecTop,
  text,
} from "./schema.ts";
import { SPEC_MAX_DEPTH } from "./source.ts";
import { paramsMatch } from "./sql-params.ts";
import { templateRefs } from "./template.ts";

/** The boundary marks of the surfaces' untrusted text (04-contract §8, 05-surfaces section 5). */
const MARKERS = ["<untrusted-data-", "</untrusted-data-"];

export type SpecCheck = { ok: true; spec: ArtifactSpecType } | { ok: false; details: SpecDetail[] };

/** Steps 1 and 2 of the validation, on a Spec already read from JSON. */
export const validateSpec = (value: unknown): SpecCheck => {
  const structure = checkStructure(value);
  if (structure.length > 0) return { ok: false, details: structure };
  const spec = ArtifactSpec.parse(value);
  const refs = checkReferences(spec);
  return refs.length > 0 ? { ok: false, details: refs } : { ok: true, spec };
};

type Path = Array<string | number>;

// ---------------------------------------------------------------------------------------------
// Step 1: the structure

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The details of Zod's issues, under `at`. */
const fromIssues = (issues: readonly z.core.$ZodIssue[], at: Path): SpecDetail[] =>
  issues.flatMap((issue): SpecDetail[] => {
    const path = [...at, ...issue.path.map((p) => (typeof p === "number" ? p : String(p)))];
    if (issue.code === "unrecognized_keys")
      return issue.keys.map((k) => ({ path: pointer([...path, k]), code: "unknown_key" }));
    if (issue.code === "custom" && issue.params !== undefined) {
      const p = issue.params as IssueParams;
      return [
        {
          path: pointer(path),
          code: p.code,
          ...(p.min !== undefined ? { min: p.min } : {}),
          ...(p.max !== undefined ? { max: p.max } : {}),
          ...(p.reason !== undefined ? { reason: p.reason } : {}),
        },
      ];
    }
    return [{ path: pointer(path), code: "malformed" }];
  });

const check = (schema: z.ZodType, v: unknown, at: Path): SpecDetail[] => {
  const r = schema.safeParse(v);
  return r.success ? [] : fromIssues(r.error.issues, at);
};

const bounds = (at: Path, min: number, max: number): SpecDetail => ({
  path: pointer(at),
  code: "out_of_bounds",
  min: String(min),
  max: String(max),
});

/** Every string, keys included: NFC once decoded, well-formed, no boundary marks; and the depth. */
const checkStrings = (v: unknown, at: Path, out: SpecDetail[]): void => {
  const one = (s: string, p: Path): void => {
    if (!s.isWellFormed() || s.normalize("NFC") !== s)
      out.push({ path: pointer(p), code: "malformed" });
    if (MARKERS.some((m) => s.includes(m)))
      out.push({ path: pointer(p), code: "untrusted_marker" });
  };
  if (typeof v === "string") one(v, at);
  else if ((Array.isArray(v) || isObject(v)) && at.length >= SPEC_MAX_DEPTH)
    // Deeper than a Spec nests (01-spec-format «Top level»): reported here and not gone into, so a
    // value given already parsed (over MCP) cannot take the stack either.
    out.push({ path: pointer(at), code: "malformed" });
  else if (Array.isArray(v))
    v.forEach((x, k) => {
      checkStrings(x, [...at, k], out);
    });
  else if (isObject(v))
    for (const [k, x] of Object.entries(v)) {
      one(k, [...at, k]);
      checkStrings(x, [...at, k], out);
    }
};

/** The names of a set (params, queries), and how many there are. */
const checkNames = (
  o: Record<string, unknown>,
  at: Path,
  min: number,
  max: number,
): SpecDetail[] => {
  const out: SpecDetail[] = [];
  const n = Object.keys(o).length;
  if (n < min || n > max) out.push(bounds(at, min, max));
  for (const k of Object.keys(o))
    if (!NAME.test(k))
      out.push({ path: pointer([...at, k]), code: "duplicate_name", reason: "name" });
  return out;
};

/** Repeated values in a list: each repeat after the first. */
const repeats = (values: readonly unknown[], at: (k: number) => Path): SpecDetail[] => {
  const seen = new Set<unknown>();
  const out: SpecDetail[] = [];
  values.forEach((v, k) => {
    if (seen.has(v)) out.push({ path: pointer(at(k)), code: "duplicate_name" });
    seen.add(v);
  });
  return out;
};

const checkParam = (v: unknown, at: Path): SpecDetail[] => {
  if (!isObject(v)) return [{ path: pointer(at), code: "malformed" }];
  if (v["kind"] === "date_range") {
    const out = check(DateRangeParam, v, at);
    if (out.length > 0) return out;
    const p = DateRangeParam.parse(v);
    const presets = p.presets ?? [];
    out.push(...repeats(presets, (k) => [...at, "presets", k]));
    if (new Set([...presets, p.default]).size > PRESETS_MAX)
      out.push(bounds([...at, "presets"], 0, PRESETS_MAX));
    if (p.custom === true && p.max_days === undefined)
      out.push({ path: pointer([...at, "max_days"]), code: "malformed" });
    return out;
  }
  if (v["kind"] === "choice") {
    const out = check(ChoiceParam, v, at);
    if (out.length > 0) return out;
    const p = ChoiceParam.parse(v);
    const values = p.options.map((o) => o.value);
    out.push(...repeats(values, (k) => [...at, "options", k, "value"]));
    values.forEach((value, k) => {
      if (!choiceValueOk(p.value_type, value))
        out.push({ path: pointer([...at, "options", k, "value"]), code: "malformed" });
    });
    if (!values.includes(p.default))
      out.push({ path: pointer([...at, "default"]), code: "malformed" });
    return out;
  }
  return [{ path: pointer([...at, "kind"]), code: "malformed" }];
};

/** A query; its `args` one by one, so that an unknown key in one is named as such. */
const QueryShape = QueryDecl.extend({ args: z.array(z.unknown()).optional() });
const checkQuery = (v: unknown, at: Path): SpecDetail[] => {
  const out = check(QueryShape, v, at);
  if (!isObject(v) || !Array.isArray(v["args"])) return out;
  v["args"].forEach((a, k) => {
    const p = [...at, "args", k];
    if (isObject(a)) out.push(...check(ParamArg, a, p));
    else if (typeof a === "string") out.push(...check(text(0, 200), a, p));
    else if (!(typeof a === "number" || typeof a === "boolean" || a === null))
      out.push({ path: pointer(p), code: "malformed" });
  });
  return out;
};

const checkBlock = (v: unknown, at: Path): SpecDetail[] => {
  if (!isObject(v)) return [{ path: pointer(at), code: "malformed" }];
  if (typeof v["type"] !== "string") return [{ path: pointer([...at, "type"]), code: "malformed" }];
  if (!Object.hasOwn(BLOCKS, v["type"]))
    return [{ path: pointer([...at, "type"]), code: "unknown_block_type" }];
  const type = v["type"] as BlockType;
  const out = check(BLOCKS[type], v, at);
  if (out.length > 0) return out;
  const needsQuery = DATA_BLOCKS.has(type) || (type === "hero" && v["value"] !== undefined);
  if (needsQuery && v["query"] === undefined)
    out.push({ path: pointer([...at, "query"]), code: "missing_query" });
  if (type === "chart") {
    const y = v["y"] as unknown[];
    if (v["kind"] === "donut" && y.length !== 1) out.push(bounds([...at, "y"], 1, 1));
    const band = v["band"] as Record<string, unknown> | undefined;
    if (band !== undefined) {
      const values = band["from_value"] !== undefined || band["to_value"] !== undefined;
      const columns = band["from_column"] !== undefined || band["to_column"] !== undefined;
      if (values && columns) out.push({ path: pointer([...at, "band"]), code: "malformed" });
    }
  }
  if (type === "board" && Array.isArray(v["groups"]))
    out.push(...repeats(v["groups"], (k) => [...at, "groups", k]));
  if (BODY_BLOCKS.has(type) && templateRefs(v["body"] as string) === undefined)
    out.push({ path: pointer([...at, "body"]), code: "malformed" });
  return out;
};

/** Step 1 (01-spec-format «Validation»): every violation of the structure. */
export const checkStructure = (value: unknown): SpecDetail[] => {
  if (!isObject(value)) return [{ path: "", code: "malformed" }];
  const out: SpecDetail[] = [];
  checkStrings(value, [], out);
  const top = SpecTop.safeParse(value);
  if (!top.success)
    for (const d of fromIssues(top.error.issues, []))
      out.push(
        d.path === "/spec_version" && value["spec_version"] !== undefined
          ? { ...d, code: "spec_version" }
          : d,
      );
  if (isObject(value["params"])) {
    out.push(...checkNames(value["params"], ["params"], 0, PARAMS_MAX));
    for (const [k, p] of Object.entries(value["params"])) out.push(...checkParam(p, ["params", k]));
  }
  if (isObject(value["queries"])) {
    out.push(...checkNames(value["queries"], ["queries"], QUERIES_MIN, QUERIES_MAX));
    for (const [k, q] of Object.entries(value["queries"]))
      out.push(...checkQuery(q, ["queries", k]));
  }
  if (Array.isArray(value["blocks"])) {
    if (value["blocks"].length < BLOCKS_MIN || value["blocks"].length > BLOCKS_MAX)
      out.push(bounds(["blocks"], BLOCKS_MIN, BLOCKS_MAX));
    value["blocks"].forEach((b, k) => {
      out.push(...checkBlock(b, ["blocks", k]));
    });
  }
  return out;
};

// ---------------------------------------------------------------------------------------------
// Step 2: the references

/** Step 2 (01-spec-format «Validation»): what blocks and queries refer to exists, and fits. */
export const checkReferences = (spec: ArtifactSpecType): SpecDetail[] => {
  const out: SpecDetail[] = [];
  const params = spec.params ?? {};
  for (const [q, decl] of Object.entries(spec.queries)) {
    const args = decl.args ?? [];
    args.forEach((a, k) => {
      if (a === null || typeof a !== "object") return;
      const p = Object.hasOwn(params, a.param) ? params[a.param] : undefined;
      const fits = p !== undefined && (p.kind === "date_range") === (a.part !== undefined);
      if (!fits) out.push({ path: pointer(["queries", q, "args", k]), code: "unknown_reference" });
    });
    if (!paramsMatch(decl.sql, args.length))
      out.push({
        path: pointer(["queries", q, decl.args !== undefined ? "args" : "sql"]),
        code: "args_mismatch",
      });
  }
  const isQuery = (name: string): boolean => Object.hasOwn(spec.queries, name);
  const ids = new Set<string>();
  spec.blocks.forEach((b, k) => {
    const at = ["blocks", k];
    if (ids.has(b.id)) out.push({ path: pointer([...at, "id"]), code: "duplicate_name" });
    ids.add(b.id);
    if ("query" in b && b.query !== undefined && !isQuery(b.query))
      out.push({ path: pointer([...at, "query"]), code: "unknown_reference" });
    if (b.type === "insight")
      b.based_on.forEach((q, j) => {
        if (!isQuery(q))
          out.push({ path: pointer([...at, "based_on", j]), code: "unknown_reference" });
      });
    if (b.type === "text" || b.type === "callout" || b.type === "insight") {
      const refs = templateRefs(b.body) ?? [];
      const body = pointer([...at, "body"]);
      if (refs.some((r) => !isQuery(r.query))) out.push({ path: body, code: "unknown_reference" });
      else if (b.type === "insight" && refs.some((r) => !b.based_on.includes(r.query)))
        out.push({ path: body, code: "template_query_not_based_on" });
    }
  });
  return out;
};
