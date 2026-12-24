// The result budget's number (docs/zh-CN/spec/05-surfaces.md §3 «Result budget»), apart from how it is
// applied (budget.ts), so that the tool descriptions and the result text can say it.

import { RESULT_BUDGET, RESULT_BUDGET_TEXT } from "@fluxvita/saveslot-contract";

/**
 * The budget of a result's text, in UTF-8 bytes (05 §3): bytes bound a host's tokens for every
 * script, where characters do not (a mostly Chinese text takes about twice the tokens per
 * character of an English one).
 */
export const BUDGET = RESULT_BUDGET;

/** The budget as the texts write it: `36,000`. */
export const BUDGET_TEXT = RESULT_BUDGET_TEXT;

/**
 * The receipts the budget shortened (05 §3): the receipt's own `omitted` cannot say it where the
 * kernel already leaves parts out (a repeated deletion's receipt has `rows`, and may have `lists`).
 */
export const SHORTENED = new WeakSet<object>();

/**
 * The lengths before the cut of the lists a cancellation's receipt was shortened by (05 §6
 * `pending_resolve`), by list: `cancelled`'s lists carry no totals in the contract, so what cuts
 * them keeps how long they were, for the text to count what it leaves out. Never sent.
 */
export const CUT_LENGTHS = new WeakMap<object, Readonly<Record<string, number>>>();
