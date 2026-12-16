// The Artifact deletion register in local mode: `control/artifact-register.json`, the service's
// own file beside the kernel's anchor (`control/anchor.json`), in the same directory so that it is
// backed up and restored with it (12-artifacts/04-lifecycle §2 «The Artifact deletion register»).
// Written as the anchor is: a temporary file in the same directory, flushed, renamed over the
// file, the directory flushed; a crash leaves the old content or the new, never part of either.
// One process writes it (the local service holds the data directory's lock): no generation.
//
// A file that is not of its form, or of a format newer than this version's, is refused and never
// rebuilt: rebuilding would forget deletions, and a restore would then bring them back.

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  type ArtifactRegister,
  type ArtifactRegisterEntry,
  ArtifactRegisterError,
  type ArtifactRegisterState,
  isRegisterEntry,
  sameEntry,
} from "./artifact-register.ts";

/** The register file's format. */
export const ARTIFACT_REGISTER_FORMAT = 1;

interface TenantPart {
  redeleted_up_to: number;
  entries: ArtifactRegisterEntry[];
}

const EMPTY: ArtifactRegisterState = { redeletedUpTo: 0, entries: [] };

/** The file's content by tenant; none when there is no file. Throws `ArtifactRegisterError`. */
function loadRegister(path: string): Map<string, TenantPart> {
  let text: string;
  try {
    text = fs.readFileSync(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return new Map();
    throw new ArtifactRegisterError(
      "register_unreadable",
      `${path}: ${(e as NodeJS.ErrnoException).code ?? "not readable"}`,
    );
  }
  const corrupt = (what: string) =>
    new ArtifactRegisterError("register_corrupt", `${path}: ${what}`);
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw corrupt("not JSON");
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw corrupt("not an object");
  const o = v as Record<string, unknown>;
  if (typeof o["format"] === "number" && o["format"] > ARTIFACT_REGISTER_FORMAT)
    throw new ArtifactRegisterError(
      "register_too_new",
      `${path}: format ${o["format"]}, newer than this version's ${ARTIFACT_REGISTER_FORMAT}`,
    );
  if (
    Object.keys(o).sort().join(",") !== "format,tenants" ||
    o["format"] !== ARTIFACT_REGISTER_FORMAT
  )
    throw corrupt("not of its form");
  const tenants = o["tenants"];
  if (tenants === null || typeof tenants !== "object" || Array.isArray(tenants))
    throw corrupt("tenants: not an object");
  const out = new Map<string, TenantPart>();
  for (const [tenant, part] of Object.entries(tenants)) {
    if (part === null || typeof part !== "object" || Array.isArray(part))
      throw corrupt("a tenant: not an object");
    const p = part as Record<string, unknown>;
    const n = p["redeleted_up_to"];
    const entries = p["entries"];
    if (
      Object.keys(p).sort().join(",") !== "entries,redeleted_up_to" ||
      typeof n !== "number" ||
      !Number.isSafeInteger(n) ||
      n < 0 ||
      !Array.isArray(entries) ||
      !entries.every(isRegisterEntry) ||
      new Set(entries.map((e) => e.artifact)).size !== entries.length
    )
      throw corrupt("a tenant: not of its form");
    out.set(tenant, { redeleted_up_to: n, entries: [...entries] });
  }
  // As this writes it, byte for byte: a key given twice (which parsing keeps the last of, silently)
  // or anything else not written here is not of its form.
  if (`${JSON.stringify(v)}\n` !== text) throw corrupt("not as it is written");
  return out;
}

export class FileArtifactRegister implements ArtifactRegister {
  readonly #path: string;
  #tail: Promise<unknown> = Promise.resolve();

  constructor(path: string) {
    this.#path = path;
    // Temporary files a crash left: never the register's content.
    const tmp = new RegExp(
      `^${basename(path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.[0-9a-f]{32}\\.tmp$`,
    );
    let names: string[] = [];
    try {
      names = fs.readdirSync(dirname(path));
    } catch {
      // No directory yet: nothing to remove.
    }
    for (const name of names)
      if (tmp.test(name)) fs.rmSync(join(dirname(path), name), { force: true });
  }

  /** Runs `f` after every operation queued before it. */
  #run<T>(f: () => T): Promise<T> {
    const p = this.#tail.then(f);
    this.#tail = p.catch(() => undefined);
    return p;
  }

  #load(): Map<string, TenantPart> {
    return loadRegister(this.#path);
  }

  #store(all: Map<string, TenantPart>): void {
    const text = `${JSON.stringify({
      format: ARTIFACT_REGISTER_FORMAT,
      // Object.fromEntries defines own properties, `__proto__` included.
      tenants: Object.fromEntries(all),
    })}\n`;
    fs.mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
    const tmp = `${this.#path}.${randomBytes(16).toString("hex")}.tmp`;
    const fd = fs.openSync(tmp, "wx", 0o600);
    try {
      try {
        const bytes = Buffer.from(text, "utf8");
        for (let off = 0; off < bytes.length; ) {
          const n = fs.writeSync(fd, bytes, off, bytes.length - off);
          if (!(n > 0)) throw new Error(`${this.#path}: write made no progress`);
          off += n;
        }
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, this.#path);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
    const dir = fs.openSync(dirname(this.#path), "r");
    try {
      fs.fsyncSync(dir);
    } finally {
      fs.closeSync(dir);
    }
  }

  #change(tenant: string, f: (part: TenantPart) => TenantPart | undefined): Promise<void> {
    return this.#run(() => {
      const all = this.#load();
      const next = f(all.get(tenant) ?? { redeleted_up_to: 0, entries: [] });
      if (next === undefined) return;
      all.set(tenant, next);
      this.#store(all);
    });
  }

  read(tenant: string): Promise<ArtifactRegisterState> {
    return this.#run(() => {
      const p = this.#load().get(tenant);
      return p === undefined ? EMPTY : { redeletedUpTo: p.redeleted_up_to, entries: p.entries };
    });
  }

  put(tenant: string, entry: ArtifactRegisterEntry): Promise<void> {
    return this.#change(tenant, (p) => {
      const i = p.entries.findIndex((e) => e.artifact === entry.artifact);
      // A `deleted` entry stays (./artifact-register.ts `put`).
      if (p.entries[i]?.state === "deleted") return undefined;
      const entries = [...p.entries];
      if (i < 0) entries.push({ ...entry });
      else entries[i] = { ...entry };
      return { ...p, entries };
    });
  }

  correct(tenant: string, was: ArtifactRegisterEntry, to: "deleted" | undefined): Promise<boolean> {
    let done = false;
    return this.#change(tenant, (p) => {
      const i = p.entries.findIndex((e) => e.artifact === was.artifact);
      if (!sameEntry(p.entries[i], was)) return undefined;
      done = true;
      const entries =
        to === undefined
          ? p.entries.filter((_, k) => k !== i)
          : p.entries.map((e, k) => (k === i ? { ...e, state: to } : e));
      return { ...p, entries };
    }).then(() => done);
  }

  /** Makes the file, empty, when there is none; one there is read, and refused if it cannot be. */
  ensure(): Promise<void> {
    return this.#run(() => {
      const all = this.#load();
      if (!fs.existsSync(this.#path)) this.#store(all);
    });
  }

  remove(tenant: string, artifact: string): Promise<void> {
    return this.#change(tenant, (p) =>
      p.entries.some((e) => e.artifact === artifact)
        ? { ...p, entries: p.entries.filter((e) => e.artifact !== artifact) }
        : undefined,
    );
  }

  setRedeletedUpTo(tenant: string, n: number): Promise<void> {
    return this.#change(tenant, (p) =>
      n > p.redeleted_up_to ? { ...p, redeleted_up_to: n } : undefined,
    );
  }
}

/** The register file of a local home: `<home>/control/artifact-register.json`. */
export const artifactRegisterFile = (controlDir: string): string =>
  join(controlDir, "artifact-register.json");

/**
 * Whether the register file can be read, for `saveslot doctor`: read only, nothing changed.
 * Undefined when it can (or there is none); the error otherwise.
 */
export function artifactRegisterProblem(path: string): ArtifactRegisterError | undefined {
  try {
    loadRegister(path);
    return undefined;
  } catch (e) {
    return e instanceof ArtifactRegisterError
      ? e
      : new ArtifactRegisterError("register_unreadable", `${path}: ${String(e)}`);
  }
}
