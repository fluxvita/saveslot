// `task` and `idempotency_key` where the service reads the parameters itself (04-contract «task» and
// «Idempotency»): the operations of the service layer (Artifacts, deletion) check them as the
// kernel's request normalizing does.

import { ContractError } from "./contract-error.ts";

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it finds
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * `task` or `idempotency_key`: non-empty, well-formed, at most 256 code points, no control
 * characters; otherwise `invalid_argument` (`malformed`). Absent: undefined.
 */
export const label = (
  p: Readonly<Record<string, unknown>>,
  k: "task" | "idempotency_key",
): string | undefined => {
  const v = p[k];
  if (v === undefined) return undefined;
  if (
    typeof v !== "string" ||
    v === "" ||
    !v.isWellFormed() ||
    [...v].length > 256 ||
    CONTROL.test(v)
  ) {
    throw new ContractError("invalid_argument", `${k}: not a well-formed label`, {
      reason: "malformed",
      param: k,
    });
  }
  return v;
};
