// The events that give a contribution item again (`restated/<k>`: 09-event-format §5.9
// «Which items are restated», §5.14). One definition, for every reader that looks for the event an
// item was last given by: one that missed a type would read an item as an earlier event gave it,
// and a deletion would leave behind what the later one gave.

/** Their types. */
export const GIVING_AGAIN: readonly string[] = [
  "deletion.confirmed",
  "deletion.cancelled",
  "values.resettled",
];

/** SQL: whether log event `e` (an alias) is of a type that gives a field's item again. */
export const givesItemsAgain = (e: string): string =>
  `${e}.type IN (${GIVING_AGAIN.map((x) => `'${x}'`).join(", ")})`;

/**
 * SQL: the ID of the row or entity block `c` (an alias of `log_content`) names as one its event
 * touches: a deletion's `results/<k>/target`, or a `rows/<k>` of a `values.resettled`. NULL for
 * any other block.
 */
export const rowNamedBy = (c: string): string =>
  `(CASE WHEN ${c}.path LIKE 'results/%/target' OR ${c}.path LIKE 'rows/%'
     THEN COALESCE(${c}.body::jsonb ->> 'row', ${c}.body::jsonb ->> 'entity') END)`;
