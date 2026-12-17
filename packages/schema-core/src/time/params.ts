// A write's business time parameters as the caller gave them
// (docs/zh-CN/spec/03-data-model/05-time.md «Writing state: parameters and defaults»). The request takes them; the
// kernel's judge resolves them and its apply records a corroboration's ends.

import type { BizPoint } from "@fluxvita/saveslot-contract-core";

export type FromParam =
  | { readonly mode: "given"; readonly value: BizPoint }
  | { readonly mode: "now" };
export type ToParam =
  | { readonly mode: "given"; readonly value: BizPoint }
  | { readonly mode: "open" }
  | { readonly mode: "next_change" };
/** `corrected_span`: intent correct with neither end given. */
export type ValidParam = { readonly from: FromParam; readonly to: ToParam } | "corrected_span";
