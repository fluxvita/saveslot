// The result budget's number (docs/zh-CN/spec/05-surfaces.md §3 «结果预算»), apart from how it is
// applied (budget.ts), so that the tool descriptions and the result text can say it.

/** The budget of a result's text, in characters (05 §3). */
export const BUDGET = 30_000;

/** The budget as the texts write it: `30,000`. */
export const BUDGET_TEXT = BUDGET.toLocaleString("en-US");
