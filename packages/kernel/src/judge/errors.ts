// Errors of `judge`. The write pipeline maps them to the contract's error codes.

export type JudgeErrorReason =
  /** `corrected_span` where the field has no value at "now" (05-time «Writing state: parameters and defaults»). */
  | "invalid_argument"
  /** The part taking effect falls where the entity has no value and lacks required fields. */
  | "validation_failed"
  /** A write to a revoked row of an event or timeless table (09-references-conflict-sync). */
  | "revoked"
  /** A ruleset version `judge` does not know. */
  | "unknown_version"
  /** Input that cannot come from a valid request (e.g. confirming a write that is not awaiting). */
  | "invalid"
  /**
   * A construct a deletion's replay does not handle in this version (D1-b, by kind): refused,
   * never judged as something else.
   */
  | "not_implemented";

export class JudgeError extends Error {
  readonly reason: JudgeErrorReason;
  readonly detail: Readonly<Record<string, unknown>>;

  constructor(reason: JudgeErrorReason, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = "JudgeError";
    this.reason = reason;
    this.detail = detail;
  }
}

/** What going back would take from a row or entity (04-contract-types `decisions_refused`). */
export type Lost =
  | { readonly reason: "row_left_absent" }
  /** The fields left empty, by their IDs. */
  | { readonly reason: "required_left_empty"; readonly fields: readonly string[] };

/** Going back refused by its result (04-write-and-read «What write n is»), with what it would take. */
export class LostError extends JudgeError {
  readonly lost: Lost;

  constructor(lost: Lost, param: string, instead: string) {
    const what =
      lost.reason === "row_left_absent"
        ? "this would leave the entity without a value on any day"
        : "this would leave a required field of the row or entity without a value";
    super("invalid_argument", `${what}; ${instead}`, { reason: "undo_target", param });
    this.name = "LostError";
    this.lost = lost;
  }
}
