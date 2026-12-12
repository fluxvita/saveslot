// The Artifact deletion register (12-artifacts/04-lifecycle §2 «The Artifact deletion register»):
// in anchor storage, apart from the tenant database, so that restoring a backup of that database
// does not bring back Artifacts deleted after it. The kernel does not know it; the service reads
// and writes it, in local mode a file of its own beside the anchor (./artifact-register-file.ts),
// in server mode two tables of the control database (./server-control-plane.ts). Each write
// returns only once it is on disk. No text: an entry is an Artifact ID, an instant and a state.

/** One deleted Artifact. */
export interface ArtifactRegisterEntry {
  readonly artifact: string;
  /** The deletion's instant. */
  readonly at: string;
  /** `intent`: written, its deletion not known committed; `deleted`: deleted. */
  readonly state: "intent" | "deleted";
}

/** A tenant's register. */
export interface ArtifactRegisterState {
  /** The restore count up to which re-deletion by the register has been done; 0 at first. */
  readonly redeletedUpTo: number;
  /** In the order they were first written. */
  readonly entries: readonly ArtifactRegisterEntry[];
}

export interface ArtifactRegister {
  /** A tenant never written reads as empty, its count 0. */
  read(tenant: string): Promise<ArtifactRegisterState>;
  /** Adds the entry, or replaces the one of the same Artifact. */
  put(tenant: string, entry: ArtifactRegisterEntry): Promise<void>;
  /** Removes the Artifact's entry; nothing when there is none. */
  remove(tenant: string, artifact: string): Promise<void>;
  /** Raises the count to `n`; a lower `n` changes nothing. */
  setRedeletedUpTo(tenant: string, n: number): Promise<void>;
}

/**
 * The register cannot be read: a file not of its form, or of a format newer than this version's.
 * Refused, never rebuilt (as the anchor is): the operations that need it answer `unavailable`.
 */
export class ArtifactRegisterError extends Error {
  override readonly name = "ArtifactRegisterError";
  readonly code = "unavailable";
  readonly reason: "register_corrupt" | "register_too_new";
  constructor(reason: "register_corrupt" | "register_too_new", message: string) {
    super(message);
    this.reason = reason;
  }
}

/** An entry as one of the register: its keys, its state. */
export function isRegisterEntry(v: unknown): v is ArtifactRegisterEntry {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    Object.keys(o).sort().join(",") === "artifact,at,state" &&
    typeof o["artifact"] === "string" &&
    typeof o["at"] === "string" &&
    (o["state"] === "intent" || o["state"] === "deleted")
  );
}
