# SaveSlot · Artifacts · 01 The Spec format

English · [简体中文](../../zh-CN/spec/12-artifacts/01-spec-format.md)

> Types are written in TypeScript and express shape only, with the conventions of [`04-contract-types.md`](../04-contract-types.md) §0.1. The constraints in comments are checked by the server; a violation reports `validation_failed` (`reason: "artifact"`), with `details` listing each violation (§6).

## 1. Top level

```ts
interface ArtifactSpec {
  spec_version: 1;
  /** Plain text, 1–80 characters, no line breaks or control characters. */
  title: string;
  /** Plain text, at most 500 characters, may contain line breaks. Shown under the title: write it only when the title does not say enough, and do not restate the title ([`02-blocks.md`](02-blocks.md) §7). */
  description?: string;
  /** At most 3. The key is the parameter name (§3). */
  params?: Record<ParamName, ParamDecl>;
  /** 1–8. The key is the query name (§4). */
  queries: Record<QueryName, QueryDecl>;
  /** 1–24; the order of the array is the order on the page. */
  blocks: Block[];
}
```

- **What a Spec does not contain**: the Artifact ID, the tenant it belongs to, the referenced slot, the revision number, the author, times. The server keeps these outside the Spec ([`../04-contract.md`](../04-contract.md) §18). So the same Spec can be handed over as a reference for use with another slot; which slot is referenced is given at creation.
- **Unknown keys are always rejected** (`unknown_key`), including those in nested objects. So a misspelled key is never silently ignored.
- **The whole Spec is at most 64 KiB**, counted in UTF-8 bytes of the stored text (next item).
- **The stored text**: when the whole Spec comes in the JSON body of an HTTP request, what is stored is the JSON text received, not one byte changed: not serialized again, not normalized, with the order of keys as it was. Over MCP, where the host or an SDK has already parsed the parameters, and for the result of a JSON Patch, the server serializes the Spec once and stores that text; the order of its keys is then the server's, which need not be the caller's. Either way the stored text is not serialized again afterwards, and `artifact.get` returns it as it is. Execution and display follow the stored order: `queries` are run in the order written, `blocks` are shown in array order.
- **How names are written**: parameter names, query names and block IDs are all `^[a-z][a-z0-9_]{0,31}$`, each unique within its own set.
- **Plain text**: every string in a Spec meant for people (titles, descriptions, labels, block text) is plain text, not Markdown, and HTML is not interpreted.
- **Strings must already be NFC**: any string in a Spec (keys and values) that, once decoded (with `\u` escapes resolved), is not Unicode NFC is rejected by the validation (`malformed`, with `path` pointing to that string). The server does not normalize for the caller: normalizing would change strings the caller wrote, and a text stored as received would have to be serialized again; normalizing only the JSON text would not reach characters written as escapes.
- **A key twice in one object**: when the JSON text received is stored (HTTP), an object in it that has the same key twice is rejected by the validation (`malformed`, with `path` pointing to that object). Through the other channels the Spec arrives already parsed, and the question does not arise.
- **At most 32 levels deep**: objects and arrays nest at most 32 deep, the Spec itself being the first (a valid Spec nests about 6 deep). A deeper object or array is rejected by the validation (`malformed`, with `path` pointing to where the limit is reached), whether the Spec arrives as text or already parsed. The same limit holds for a `value` in a JSON Patch (`malformed` at `"/patch/<n>"`).

## 2. What is not accepted

HTML, scripts, styles (colors, font sizes, CSS, class names), remote resources (images, fonts, links) and inline datasets (numbers written directly into the Spec) are not accepted. The numbers shown on the page can only come from query results. None of these has a key, and writing them is rejected as an unknown key.

**Display items declared by the author are not data**: the `options` of a `choice` parameter, constants in blocks (such as `from_value` and `to_value` of `band`), and the `groups` of `board` are static display items the author wrote down; they are not shown as data, and are bound by their own limits on count and length.

## 3. Parameters

Values the viewer can switch on the page. Parameters are the only interaction on the page: switching a parameter only evaluates again with another set of values, and does not change the Spec.

```ts
type ParamName = string;

type ParamDecl = DateRangeParam | ChoiceParam;

interface DateRangeParam {
  kind: "date_range";
  label: string;                         // 1–40 characters
  /** The default range. */
  default: DateRangePreset;
  /** The presets offered on the page, at most 8, including default. When not given, only default. */
  presets?: DateRangePreset[];
  /** Whether the viewer may enter custom start and end dates. Default false. */
  custom?: boolean;
  /** The maximum number of days of a custom range. Required when custom is true; at most 366. */
  max_days?: number;
}

type DateRangePreset =
  | "today" | "yesterday"
  | "last_7_days" | "last_30_days" | "last_90_days"
  | "this_week" | "last_week" | "this_month" | "last_month" | "this_year";

interface ChoiceParam {
  kind: "choice";
  label: string;                         // 1–40 characters
  value_type: "text" | "integer" | "date";
  /** 2–50 items; no value repeats. */
  options: Array<{ value: string; label: string }>;   // value and label each 1–60 characters
  default: string;                       // must be one of the values in options
}
```

- **Dates are computed in the slot's time zone**: at evaluation, `today`, `this_week` and the like are turned into start and end dates (first and last day included) in the time zone of the slot the Artifact references; a week starts on Monday, the same as `date_trunc('week', …)` in restricted SQL. `this_week`, `this_month` and `this_year` are the whole calendar period that holds today (Monday to Sunday, the 1st to the last day of the month, January 1 to December 31), days after today included, as `last_week` and `last_month` are the whole period before; `today` and `yesterday` are one day, and `last_7_days`, `last_30_days` and `last_90_days` end today. For a range up to today, use a `last_…_days` preset.
- **How values are written**: `integer` as a decimal string, `date` as `YYYY-MM-DD`, the same as the encoding of values in the contract.
- **No multiple choice**: the number of selected items is not fixed, so it cannot be written as a fixed number of positional parameters, and restricted SQL takes no array parameters ([`11-restricted-sql.md`](../03-data-model/11-restricted-sql.md) "Statement shape").
- **Options are static**: they are not taken from query results, so the value passed in can be checked before evaluation ([`03-evaluation.md`](03-evaluation.md) §3).

## 4. Queries

```ts
type QueryName = string;

interface QueryDecl {
  /** One restricted SQL statement (a single SELECT), using the table and field names of the referenced slot. At most 8,000 characters. */
  sql: string;
  /** The sources of the positional parameters $1…$n, in order; their number must equal the number of $n in the SQL. */
  args?: QueryArg[];
  /** The maximum number of rows returned. Default 100, at most 500. */
  max_rows?: number;
}

type QueryArg =
  | { param: ParamName }                          // the current value of a choice parameter
  | { param: ParamName; part: "from" | "to" }     // the start or end date of a date_range parameter
  | string | number | boolean | null;             // a constant; a string at most 200 characters
```

- **The rules of the SQL are the rules of restricted SQL** (the `sql` setting, [`11-restricted-sql.md`](../03-data-model/11-restricted-sql.md)): names are resolved by name and bound again at each evaluation; `saveslot_today()` and `saveslot_now()` can be used; `NOW()` cannot. Artifacts have no SQL allowlist of their own.
- **Only the referenced slot can be read**: at evaluation the visible range is narrowed to this one slot ([`03-evaluation.md`](03-evaluation.md) §2). A table of another slot is reported as not found, by the rules of restricted SQL.
- **Parameters are passed only as positional parameters**, never spliced into the SQL text. Both `from` and `to` of `date_range` are `date`.
- **Derived tables**: a measure that several Artifacts and several Agents will reuse is better made a derived table of the slot, with the query doing only the window, ordering and cutting; validation gives a hint when it finds a reusable aggregate (§6.2). What a derived table cannot do (details, joins across tables, measures that depend on "today") is queried from the base tables as usual.

## 5. Blocks

The common fields of blocks and the bindings of each type are in [`02-blocks.md`](02-blocks.md). Only the rules that concern the Spec as a whole are listed here:

- The order of `blocks` is the order on the page; on a phone they are laid out in a single column in this order.
- Each block's `id` is unique within the Spec, and is used to locate it when changing ([`../04-contract.md`](../04-contract.md) §18 "Writes").
- The query name a block refers to must be in `queries`, where `query`, `based_on` and a `{{query_name.column_name}}` in a body ([`02-blocks.md`](02-blocks.md) §4) all count as references; a query in `queries` that no block refers to gets a warning, not a rejection.

## 6. Validation

Saving (create, update, restore) takes the steps below in order; if a step has errors the next is not taken, and all the errors that step found are returned at once.

1. **Structure**: the JSON parses; strings are all NFC (§1); keys and types match this chapter and [`02-blocks.md`](02-blocks.md); limits; how names are written; leftover untrusted boundary marks ([`05-surfaces.md`](../05-surfaces.md) section 5).
2. **References**: the queries blocks refer to exist: `query`, `based_on`, and the query names of `{{query_name.column_name}}` in the bodies of `text`, `callout` and `insight` (when not there, `path` points to `body`, [`02-blocks.md`](02-blocks.md) §4); the parameters queries refer to exist; the number of `$n` equals that of `args`; block IDs do not repeat.
3. **Trial run**: each query is run as the caller, on the referenced slot, with the parameters' default values ([`03-evaluation.md`](03-evaluation.md)). At creation, the Artifact ID is assigned before this step, and the trial run's reads carry it ([`03-evaluation.md`](03-evaluation.md) §6). The trial run is bound by the time budget of the whole evaluation, and when some query was not run, saving is refused ([`03-evaluation.md`](03-evaluation.md) §4).
4. **Bindings**: against the column definitions the trial run gives (column name, type, unit), each column a block binds is checked to exist, to have a usable type and to fit the shape ([`02-blocks.md`](02-blocks.md) §2). Column definitions do not depend on how many rows were returned, so the check works even when the trial run's result is empty.

### 6.1 Errors

`validation_failed` is reported with `reason: "artifact"` (a new value). `details` has one entry per error, in the existing `ValidationDetail` shape ([`04-contract-types.md`](../04-contract-types.md) §9): `path` is a JSON pointer into the Spec (such as `"/blocks/2/y/0"` or `"/queries/daily/sql"`), `code` is the detail code, and `line`, `sql_reason` and `max` are written as they already are.

**Existing detail codes used**:

| `code` | What it means in a Spec |
|---|---|
| `malformed` | Not valid JSON, a value of the wrong type, or a string that is not NFC once decoded (§1) |
| `out_of_bounds` | A count, length or size over its limit (with `max`) |
| `duplicate_name` | A block ID or option value repeats; also used, with `reason: "name"`, when a declared name (a parameter name, a query name, a block ID) is not written as required |
| `unknown_reference` | A block refers to a query that does not exist (including the query name of a `{{query_name.column_name}}` in a body, and a `query` or `based_on` entry not written as a name: it names no query); `args` refers to a parameter that does not exist, or `part` does not fit the kind of the parameter |
| `untrusted_marker` | Leftover untrusted boundary marks |

**New detail codes**:

| `code` | When | Carries |
|---|---|---|
| `unknown_key` | An unknown key | — |
| `spec_version` | An unrecognized `spec_version` | — |
| `unknown_block_type` | An unrecognized block type | — |
| `args_mismatch` | The number of `$n` differs from that of `args` | — |
| `query_failed` | In the trial run, restricted SQL rejects the query or it fails while running; a single query timing out is this too | `sql_reason`, `line` (the same values as `sql_rejected`; a timeout is `timeout`); `sql_message`, what `sql` says of the same SQL, and `suggestion` when it gives a fix (neither for a timeout or an internal error) |
| `trial_budget_exceeded` | In the trial run, the time budget of the whole evaluation ran out and some query was not run (`path` points to the first of them) | — |
| `missing_query` | A block needs data and has no `query` (such as a `hero` given a `value` but no `query`) | — |
| `template_query_not_based_on` | A `{{query_name.column_name}}` in an `insight`'s body references a query not in its `based_on` | — |
| `patch_test_failed` | A `test` in the JSON Patch of `artifact.update` does not hold (`path` is `"/patch/<n>"`, `n` being that operation's index) | — |
| `patch_path_missing` | The path of an operation in the JSON Patch does not exist in the Spec (`path` as above) | — |
| `binding_column_missing` | A bound column (including the column of a `{{query_name.column_name}}` in a body, with `path` pointing to `body`) is not in the query result | `columns` (a new accompanying field: the names, types and units of the columns the query actually has) |
| `binding_type_mismatch` | The column's type does not fit this binding (such as a numeric axis bound to `text`) | `columns` |
| `binding_shape` | The shape of the query does not fit this block (such as the trial run of a scalar binding returning several rows) | — |
| `action_invalid` | The table, a field or a value of an action block does not meet the requirements ([`05-actions.md`](05-actions.md) §1, §6) | `reason` |

- **The database's raw error is not returned, nor is the trial run's result.** The rows of a trial run appear in no error or receipt.
- **When a column's type is `unknown`** (the kernel cannot infer a type), a binding that requires a number reports `binding_type_mismatch`, with an explanation suggesting an explicit cast in the SQL; a binding that only shows the value as text accepts it as usual.

### 6.2 Warnings

A successful save may carry them; they do not stop the save. They are added to the existing `Warning` union type ([`04-contract-types.md`](../04-contract-types.md) §7), each with a `path`:

| `code` | When |
|---|---|
| `query_empty` | A query returns 0 rows in the trial run |
| `scalar_missing` | The value of a scalar binding is `null` in the trial run |
| `query_unused` | A query is not referred to by any block (being referred to only by a `{{query_name.column_name}}` in a body counts as referred to) |
| `derived_candidate` | An aggregate in a query has the same rule as an existing derived table in the slot, or recurs in other Artifacts that reference the same slot; using or creating a derived table is suggested. **Not given in this version yet**: when two aggregates count as the same rule is still to be defined, and a save does not give this warning until it is |
| `insight_literal_number` | A number appears in the body of an `insight` outside `{{…}}` ([`02-blocks.md`](02-blocks.md) §5) |

## 7. Version evolution

- `spec_version` has only `1` for now. **Changes are additive only**: adding optional keys, block types and enumeration values does not raise `spec_version`; a renderer that meets an unrecognized block type preserves its `width`, `title` and `note`, shows "Update required (unknown block: `<type>`)" in its body, and renders the rest as usual.
- **When a renderer, showing an Artifact, meets something it does not know** (saved or given by a newer version), it shows it as below; where only one place is affected, the rest renders as usual:
  - A key it does not know: ignored. This is for display only; validation on saving still refuses unknown keys (§6).
  - An enumeration value it does not know (a new value of a known key): where it decides a block's kind or how the block is drawn, that block shows "Update required"; elsewhere the key is treated as not written.
  - This does not cover a value in a value column of a query's result (`polarity_column`, `tone_column`): a value it does not know is handled as [`02-blocks.md`](02-blocks.md) says for "anything else" in that column, with no placeholder, so a value added by a newer version may be drawn wrongly. `down_to` of `goals` is such a value: a renderer that does not know it draws the current value as a share of the target.
  - A date range preset it does not know: not offered in the parameter bar; when it is the range shown, the bar gives its start and end dates in place of a name, and an evaluation made for another parameter's change is sent it unchanged.
  - A kind of parameter it does not know: the parameter bar shows its `label`, not its value, and it cannot be changed; an evaluation leaves its value out, and the service takes the default.
  - A query state in the evaluation result it does not know: the blocks that reference the query show "This value needs an update to be shown"; a cell encoding it does not know: that cell shows the same sentence.
  - A `spec_version` newer than the renderer knows: the whole Artifact shows only "Update required", and no block is drawn.
- Only an incompatible change (changing the meaning of a key, removing a key) raises `spec_version`; the server then accepts both the old and the new version, and saved revisions are not rewritten.
- **An old process meeting a new form**: in server mode, processes of several versions may run at the same time. When a process finds, in a stored Spec, a block type, key or kind of parameter it does not know (saved by a newer version), it answers `update`, `restore`, `get` with an evaluation, `evaluate` and `health` on this Artifact with `unavailable` (`outdated`), not a validation error: the Spec is not wrong, this process is old.
- When several slots can be referenced later: an optional table of slot aliases is added at the top level and an optional `slot` in `QueryDecl`; when it is not written, it still means the only referenced slot. This is additive and does not raise the version.

## 8. Example

```json
{
  "spec_version": 1,
  "title": "Spending dashboard",
  "params": {
    "period": { "kind": "date_range", "label": "Period", "default": "last_7_days",
                "presets": ["today", "last_7_days", "this_month"] }
  },
  "queries": {
    "summary": {
      "sql": "SELECT count(*) AS entries, sum(amount) AS total FROM expenses WHERE spent_on BETWEEN $1 AND $2",
      "args": [{ "param": "period", "part": "from" }, { "param": "period", "part": "to" }]
    },
    "daily": {
      "sql": "SELECT spent_on AS day, sum(amount) AS total FROM expenses WHERE spent_on BETWEEN $1 AND $2 GROUP BY spent_on ORDER BY spent_on",
      "args": [{ "param": "period", "part": "from" }, { "param": "period", "part": "to" }]
    }
  },
  "blocks": [
    { "id": "kpis", "type": "stats", "width": "full", "query": "summary",
      "items": [{ "label": "Entries", "column": "entries" }, { "label": "Spent", "column": "total" }] },
    { "id": "trend", "type": "chart", "width": "full", "query": "daily",
      "kind": "line", "x": "day", "y": ["total"] },
    { "id": "list", "type": "table", "width": "full", "query": "daily",
      "columns": [{ "label": "Date", "column": "day" }, { "label": "Spent", "column": "total" }] }
  ]
}
```

Three blocks, and each evaluation runs two queries; the line chart and the table share `daily`. Turning the line chart into a bar chart changes only `kind`, not the SQL.
