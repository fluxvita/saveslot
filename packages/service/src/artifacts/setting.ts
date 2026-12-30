// What a tenant's Artifacts need of the deployment (`ServedTenant.artifacts`): apart from the
// operations, which take a served tenant, so that callers.ts can name it.

import type { ArtifactRegister } from "../artifact-register.ts";
import type { CheckIntervals } from "./interval.ts";

/** What a tenant's Artifacts need of the deployment (`ServedTenant.artifacts`). */
export interface ArtifactSetting {
  readonly mode: "local" | "server";
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
  readonly role: string;
  /** Why its application-layer storage could not be opened; absent: it was. */
  readonly unavailable?: "outdated" | "no_format" | "unopened";
  /** The address to view an Artifact at; absent in local mode, or with no viewer configured. */
  readonly link?: (id: string) => string;
  readonly intervals: CheckIntervals;
  /** The Artifact deletion register: absent, deletions are refused (`unavailable`). */
  readonly register?: ArtifactRegister;
  /**
   * Told once an Artifact is deleted: its rows of the index of shares go. It never throws; what it
   * misses, the tenant's clean-up finds. Absent where nothing is shared (local mode).
   */
  readonly deleted?: (artifact: string) => Promise<void>;
  /**
   * Told once a new revision is saved: what is public of it is evaluated afresh. It never throws and
   * takes a second at most; what it misses is given for as long as a result is kept. Absent as
   * `deleted` is.
   */
  readonly revised?: (artifact: string) => Promise<void>;
  /**
   * The public shares the links of its Artifacts name, paused ones too (12-artifacts/
   * 07-public-links): for the owner alone, who is told of those that stand (`publicStanding`).
   * Absent where there are no links (local mode).
   */
  readonly publicNamed?: () => Promise<readonly string[]>;
}
