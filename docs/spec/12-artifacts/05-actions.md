# SaveSlot · Artifact · 05 Writing data on the page

English · [简体中文](../../zh-CN/spec/12-artifacts/05-actions.md)

> A person records data in the viewer directly, without an Agent relaying it. An action is written into the Spec by an Agent like any other block; it takes effect only once the person has enabled it, and writes as that person. Why it is done this way is in the decision record [`../../zh-CN/process/decisions/artifact-actions.md`](../../zh-CN/process/decisions/artifact-actions.md) (in Chinese).

An **action block** is a block that can write data. There are two: `record` (record an entry, section 1) and `worklist` (change the state or the fields of rows in a list, section 6).

- **It can be used in the viewer only**: the operations below exist on `/web` alone and are called by a web session. A user session and a connection on `/v1` do not have them; they can `write` directly as it is.
- **The rules of the write are those of `write`**: version conflicts, awaiting confirmation and high impact apply as before ([`../04-contract.md`](../04-contract.md) section 5).
- **Nothing is deleted on the page**; a person can only undo what they wrote themselves through this Artifact.

## 1. `record`

```json
{ "id": "day_health", "type": "record", "title": "Today's measurements",
  "table": "daily_health", "match": ["measured_date"], "on_change": "correct",
  "fields": [
    { "field": "measured_date", "from": "input", "default": "today" },
    { "field": "weight_kg", "from": "input" },
    { "field": "water_ml", "from": "input" }
  ] }
```

```ts
interface RecordBlock extends Omit<BlockBase, "note"> {
  type: "record";
  table: TableName;                    // an event table or a table without time in the referenced slot, a base table
  fields: RecordField[];               // 1 to 12, no field twice
  match?: FieldName[];                 // fill in the row of a day; without it, always a new row
  on_change?: "correct" | "update";    // the intent when an existing value is changed, "correct" by default; only with match
}

type RecordField =
  | { field: FieldName; from: "input"; default?: "today" }   // the person fills it in; default only for a date field
  | { field: FieldName; from: "const"; value: unknown }      // a fixed value the Agent set; text at most 60 characters
  | { field: FieldName; from: "today" }                      // a date field
  | { field: FieldName; from: "now" };                       // a zoned_datetime field
```

- **`match`**: exactly one `date` field, whose `from` is `input` or `today`; fields whose `from` is `const` can be added (such as the row of one habit on that day). When no row meets it, a row is added; when one does, that row is changed.
- **`match` is not a unique constraint.** Only writes from the page look at it; Agents and connectors do not know it, so a day can have several rows. At most 5 are listed and the person picks the one to change; when there are more, the block says so.
- **`default` is used for a new row only**: for an existing row, the values it has are shown.
- **Changing an existing row writes only the fields the person changed**; the fields of `match`, `const`, `today` and `now` are not written.
- **The intent**: filling a field that was shown empty is an `update`; changing an existing value follows `on_change`. Whether it is empty goes by the version the person saw. When both occur, they are two ops of one request with the same `ver`.
- **A Spec has at most 8 action blocks**; more is `out_of_bounds`.
- **There is no `note`**: the text beside an action is not written by an Agent, so that it cannot disagree with what will be written.

**Checked in addition on saving** ([`01-spec-format.md`](01-spec-format.md) §6, step 4; no data is written). All are reported as `action_invalid`, with a `reason`:

| `reason` | When |
|---|---|
| `table` | The table does not exist, or is a derived table, an external read-only table or a state table |
| `field` | The field does not exist, or is a source key field or a `ref` field |
| `value` | The value of `const` does not fit the field's type or values; `default`, `today` or `now` is used on a type it does not fit |
| `required` | A required field is not listed |
| `match` | `match` does not meet the requirements above |

## 2. Enabling

Enabling means "I have looked at this content and agree that it writes in my name". A block that is not enabled shows what it would write and "Enable", and cannot be filled in.

- **By person**: each person enables for themselves, nobody for another. It takes `saveslot.write` on the referenced slot, and the slot in their range.
- **Bound to the content**: what is kept is the block's **content hash** and the restore count at the time, and the block is enabled only while both equal those now. After a restore from a backup everything has to be enabled again; otherwise a block disabled after the backup would come back to life. Only the latest is kept for each person and block; disabling deletes it.
- **The hash covers the whole resolved block, except title, width and whether it is shown.** Tables and fields enter it by ID, with their types, units, enum values, whether they are required, and the names shown: display names in every language, or the name of the table or field where there is none. So a change of type, of unit or of a name shown, or a field deleted and made again under the same name, has to be enabled again; renaming a field that has a display name does not.
- **The request to enable carries the hash the person saw**; when it differs from the one now, it is refused with the new view. Comparing and keeping are in one transaction.
- **Before enabling, everything the hash covers is shown**: which table is written, where the value of each field comes from, what the fixed values are, and how an existing row is found; a name given in several languages is listed in all of them. Names and values come from the view the server gives; the components put the sentences together from the view, not from text in the Spec.
- **The title is drawn outside the frame of the action.** The title and the text of neighbouring blocks are not in the hash, and an Agent can still change them after enabling; the frame holds only names and values the server gave, and those are what counts.
- **It is checked again at every run.** After disabling, a retry that had not written yet no longer writes; one that had still gets its result.
- **A web session cannot add or change an action block**: in the result of `artifact.update` and `artifact.restore`, each action block, apart from title, width and whether it is shown, has to be the same as the block with the same `id` in `base_rev`; one that differs or is new is refused (`invalid_argument`, `actions_need_agent`). They are compared as the query part is ([`../04-contract.md`](../04-contract.md) §18). Removing and moving are allowed.
- **No reverification is asked for.** The risk that remains: a script injected into the viewer could enable actions a Spec already has, fill them in and click for the person, but could not add an action; everything it writes stays in the history and can be undone.
- **When a table or field changes**: a block is `unavailable` when any check of section 1 fails now; it says why, and can be neither enabled nor filled in. So it is not only a deleted table or field: a type changed so that a fixed value no longer fits, or a new required field in the table, counts too. The health check reports such a block as `action_invalid`, and the `affected_artifacts` of a schema draft's receipt count the tables and fields of action blocks too ([`04-lifecycle.md`](04-lifecycle.md) §5).

## 3. Running

The page sends: the block's ID, the hash seen, an idempotency key, the dates shown (field by field, and whether the person touched each), the row picked with its `ver` (or "no row"), the fields the person changed with their new values, and for each of these whether it was shown empty. Fields not changed are not sent. The page sends neither the table's name nor the intent of a field.

The server, in one write transaction ([`../02-architecture.md`](../02-architecture.md) §4 "The internal entry for writes from a page"), in this order:

1. checks the caller: `saveslot.write` on the slot, the slot in their range, the Artifact still there;
2. looks the idempotency key up in the records of actions, whatever their restore count, and answers from the record when it is there; with other content, `idempotency_key_reuse`;
3. checks that the hash seen, the hash now and the hash kept on enabling are the same;
4. checks the date; with `match`, looks for the row again by its condition;
5. writes as the person;
6. writes the record of the action, and commits.

- **Dates**: the server works out "today" in the slot's time zone, at the instant the request arrived. A default date the person did not touch must still be today, or the run is refused; a date they picked is not affected. The same holds when the date of `match` comes from `today`: the page sends back which day it showed; otherwise, past midnight, the person would be looking at "no row" for yesterday while today is written. The date of `match` cannot be in the future; other dates follow the field's own rules.
- **When the row has changed**: the person saw "no row" and there is one now: refused, with the new view. When they picked a row, it is written as long as it still meets `match`, whatever other row has appeared; an old `ver` goes by the conflict rules.
- **Clearing** an optional field is the value `null`; a required field cannot be cleared.
- **The page makes the idempotency key when the control becomes usable**, and a new one only after a definite result. The key given to the kernel is computed by the server from the principal, the Artifact, the block and the page's key. When no answer came, the page locks the input and retries with the same key; after 24 hours it no longer retries with it.
- **The source**: the `origin` of `write.head` records the Artifact and the revision. Values the person filled in, picked or cleared are recorded as given by them; `const`, `today`, `now` and a default date not touched, as preset ([`../09-event-format.md`](../09-event-format.md) §5.6, §5.7).

**A request that is itself wrong** is `invalid_argument`, and nothing is written: `values` has a field that is not `input`, or a field of `match`; `row` is given without `match`, or not given with it; a date that has to be sent is missing; a date that comes from `today` has `touched: true`; an existing row is changed with no field changed, or without `was_empty`.

**A refusal** writes no data. It is `action_refused`, with a `reason` and the view now, taken for the date of the request; whoever may not see the block gets no view:

| `reason` | When | The page |
|---|---|---|
| `changed` | The block's content differs from what the person saw | Shows the new content, to be enabled again; what was filled in stays |
| `not_enabled` | Not enabled, disabled since, or enabled before a restore from a backup | Shows "Enable" |
| `unavailable` | Since the page was opened, a table or field no longer passes the checks of section 1, or the referenced slot was removed (one deleted whole is answered the same way, [`04-lifecycle.md`](04-lifecycle.md) §2) | Says why; what was filled in stays |
| `date_passed` | A default date not touched is no longer today | Asks which day to write to; what was filled in stays |
| `future_date` | The date of `match` is in the future | Marks the date |
| `row_appeared` | The person saw no row and there is one now | Shows that row; what was filled in stays |
| `row_gone` | The row picked is revoked, in the grace period of a deletion, or no longer meets `match` | Shows the rows there are now |

A value that breaks a rule of its field is `validation_failed`, as with `write`, naming the field.

## 4. Records of actions, and undo

**The records of actions** are in the application-layer storage (`artifact_actions`) and commit in the same transaction as the data. A record has: the Artifact, the block, the principal, the operation number, the restore count, the ID of the table and that of the row (for a state table, of the entity), the instant, the result code of each field, item IDs, what became of an undo, and keyed hashes of the idempotency key and of the request's content. It also says whether a row was added or changed. **It has no value.**

- The latest 20 are kept for each person and block; those within the idempotency window (25 hours) are not dropped for that limit. After the window, the hashes of the key and of the request are deleted.
- The records and what was enabled go with the Artifact when it is deleted, and with the slot when it is removed or deleted whole. A privacy deletion of single data does not clear them: the ID of the row or entity, operation number, instant and block ID stay until the record is pushed out, and the deletion preview lists this under what will not be deleted.
- After a restore from a backup, records with another restore count cannot be undone, but those within the window still answer for their keys: the kernel's keys are restored with the log and do not look at the restore count, so if they were not recognized here, every retry with the same key would fail although the data had been written.

**Each block lists the latest 3 the person wrote themselves**, also after a reload. The values are read from the rows, not from the records. The state follows from the record, the state of its item now and the history of the row:

| State | When |
|---|---|
| Written | At least one field took effect, and of the fields written some are still in effect; also when it was confirmed or taken later through an item |
| No change | Every field equals the value there |
| Waiting for confirmation, or in conflict | No field took effect, an item was opened and is still open; links to it |
| Not applied | No field took effect, and the item was rejected or superseded |
| Undo waiting for confirmation | The undo went to confirmation and the item is still open; links to it |
| Undone | What was written is undone, here or elsewhere, and was not brought back since |
| Changed since | None of the fields written is still in effect; for a new row, the row was written again later; also when an undo was itself reverted elsewhere. Links to the history |

**Comparing `ver` alone is not enough**: it also changes when other fields change, while what was written here is still in effect. So the state goes by which operation each field's present value comes from, in the history of the row. For a state table it is whether any part of the interval written here still comes from it: when it was written up to a certain day, the present value comes from another operation after that day, though nobody changed it.

**Whether it can be undone is given apart**, not inferred from the state. Only one that is written may be, and not in these cases, with the reason shown:

| Reason | When |
|---|---|
| `confirmed_item` | It took effect only through an item that was confirmed or taken, by another operation; handled in the history |
| `deleting` | The row is in the grace period of a deletion |
| `source_deleted` | The source of this write was removed by a privacy deletion |
| `restored` | A backup was restored after this write |

When some fields took effect it counts as written, and the block says which fields are waiting.

- **Undo uses the same entry**, with an idempotency key of its own, and names the record. Checked: the person wrote it themselves, it belongs to this Artifact, the restore count is the same. The block need not be enabled or still be there.
- **A new row is undone by `revoke`**, and the row's `ver` must still be the one that write gave.
- **A change is undone by `revert: {undo}`.** The kernel skips fields that later writes have covered and lists them in `skipped_superseded`: while some are still in effect it can be undone, and the result says which were skipped. When all are skipped, closing rolls everything back, so that no write that changed nothing is left behind, and the answer is "changed since".
- **Only an undo that took effect is marked undone.** When other rows already refer to a new row, revoking it needs confirmation: the item's ID is kept, and the state is read from the item. Confirmed, it is undone; rejected, it is written again and can be undone again; superseded, because the row was written meanwhile, it is changed since.
- An undo with a new key of a record that cannot be undone now is answered with its state and the reason, without an error and without another item. An undo cannot itself be undone on the page.

## 5. Operations and types

All on `/web` only ([`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §3), under the path `/web/artifacts/{id}/actions/{block}`:

| Operation | Path | What it does |
|---|---|---|
| `artifact.action_view` | `GET …?date=` | The view of a block now; used when the date is changed |
| `artifact.action_enable` | `POST …/enable` | Enables, with `hash` |
| `artifact.action_disable` | `POST …/disable` | Disables |
| `artifact.action_run` | `POST …/run` | Runs |
| `artifact.action_undo` | `POST …/undo` | Undoes one record |

```ts
type ActionView = RecordView | WorklistView;   // WorklistView: §6

interface RecordView {
  type: "record";
  block: BlockId;
  state: "enabled" | "needs_enable" | "read_only" | "unavailable";   // read_only: no permission to write; unavailable: a check of section 1 fails now, or the referenced slot was removed
  /** Only when unavailable. Apart from source_removed, the reasons of section 1, with the field when one is concerned. */
  unavailable?: { reason: "source_removed" | "table" | "field" | "value" | "required" | "match"; field?: FieldName };
  enabled_before?: true;               // when needs_enable: it was enabled, and the content changed since
  hash?: string;                       // absent when unavailable
  table: { name: string; label?: Record<string, UntrustedText> };
  fields: Array<{
    field: FieldName; label?: Record<string, UntrustedText>;
    type: FieldType; unit?: string; values?: string[]; required: boolean;
    min?: string; max?: string; scale?: number;   // when the field has them; not in the hash, they can only make a write refused
    from: "input" | "const" | "today" | "now";
    value?: unknown;                   // the value of const
    default?: "today"; match?: true;
  }>;
  on_change?: "correct" | "update";
  today: DateStr; timezone: string;
  date?: DateStr;                      // with match: the day of the rows below
  rows?: Array<{ row: RowId; ver: Ver; values: Values }>;   // with match; at most 5
  more_rows?: true;
  recent: ActionEntry[];               // the person's own latest 3
}

interface ActionEntry {
  id: string; at: Instant; kind: "created" | "changed";
  table: TableId; row?: RowId; entity?: EntityId;   // entity for a state table; the table written then, also when the block has another now
  state: "written" | "unchanged" | "waiting" | "conflict" | "not_applied" | "undo_waiting" | "undone" | "changed_since";
  undoable?: true;
  undo_blocked?: "confirmed_item" | "deleting" | "source_deleted" | "restored";
  values?: Values;                     // read now, only the fields the block still has; absent when the row cannot be read or the table is another one
  pending?: Array<{ field: FieldName; item: ItemId }>;
  item?: ItemId;
}

interface ActionRunParams {
  hash: string;
  /** The date field of match, wherever it comes from, is always here; for a new row, so is every date field with a default. Touched or not, and not in values.
   *  When an existing row is changed, date fields other than that of match go into values like any field. For one that comes from today, touched can only be false. */
  dates?: Array<{ field: FieldName; value: DateStr; touched: boolean }>;
  row?: { row: RowId; ver: Ver } | null;   // required with match; null: the person saw no row
  values: Array<{ field: FieldName; value: unknown; was_empty?: boolean }>;   // was_empty is required when an existing row is changed
}

interface ActionEnableParams { hash: string }

interface ActionUndoParams { entry: string; date?: DateStr }   // date: the day of the view in the result, today by default

/** The result of view, enable and disable. */
interface ActionViewResult extends CommonResult { view: ActionView }

/** The result of run and undo. */
interface ActionResult extends CommonResult {
  entry: ActionEntry;
  skipped?: FieldName[];               // undo: fields later changes had covered, not put back
  view?: ActionView;                   // the view now, taken for the date of the request; absent when the block is gone
  replayed?: true;
}
```

- **The idempotency key** is given as everywhere: `action_run` and `action_undo` must have the `Idempotency-Key` header; without it, `invalid_argument` (`missing`).
- **Values are written** as in `query` and `write`, those with a unit as `Quantity`. `rows[].values` has only the fields in the block.
- **An evaluation brings the views**: for a web session the result of `artifact.evaluate` has `actions`, the view of each action block shown, by block ID, and it is part of the `etag`. Other callers do not get it. It is always today's: once the person has picked another date, a refresh must not replace the view with it, and the page asks `artifact.action_view` for that day.
- **A `record` does not count towards the time and size budget of an evaluation**: the blocks, the rows and the records all have limits.
- **A refresh does not overwrite what is being filled in**: when the row below has changed the page says so, and saving goes by the `ver` the person saw and the conflict rules.
- **The components only emit events** and call nothing themselves; when a host page does not take them, action blocks are not shown ([`../13-web-viewer/04-host-components.md`](../13-web-viewer/04-host-components.md)).

## 6. `worklist`

A list of rows of one table, each with a few actions: change its state in one click, or edit some of its fields. Sections 2 to 5 hold for it as well; only what differs is here.

```json
{ "id": "todo", "type": "worklist", "title": "To do",
  "table": "tasks",
  "where": [{ "field": "status", "op": "!=", "value": "done" }],
  "order": [{ "field": "due", "dir": "asc" }], "limit": 20,
  "show": ["title", "status", "due"],
  "actions": [
    { "name": "finish", "kind": "set", "field": "status", "to": "done" },
    { "name": "fix", "kind": "edit", "on_change": "correct", "fields": ["title", "due"] }
  ] }
```

```ts
interface WorklistBlock extends Omit<BlockBase, "note"> {
  type: "worklist";
  table: TableName;                    // a base table of the referenced slot, of any of the three time types
  where?: Array<{ field: FieldName; op: WhereOp; value?: Value | Value[] | boolean }>;   // at most 8, all must hold; written as the where of query, without valid_from and valid_to
  order?: Array<{ field: FieldName; dir: "asc" | "desc" }>;   // at most 3; equal ones go by the ID of the row or entity
  limit?: number;                      // 1 to 50, 20 by default
  show: FieldName[];                   // 1 to 8
  actions: WorklistAction[];           // 1 to 3
}

type WorklistAction = { name: string } & (   // unique in the block, written like a block ID; not shown
  | { kind: "set"; field: FieldName; to: Value }          // written in one click
  | { kind: "set"; field: FieldName; choose: true }       // the person picks one of the field's values
  | { kind: "edit"; fields: FieldName[]; on_change?: "correct" | "update" });   // 1 to 6 fields; the default of on_change is below
```

- **The rows are read from the table, not taken from a query of the Spec.** A query could put another row's ID beside a row, and what the person clicks would not be what is changed. The price is that it can only filter and order one table; totals and charts cannot be changed.
- **A row of a state table is an entity**, with the values in effect now. An entity with no stretch in effect now (a stretch was revoked, or it has not begun) is not listed, and a run on it answers `row_gone`.
- **A write to a state table carries no interval** and follows the rules of `write` ([`../04-contract.md`](../04-contract.md) section 5): `update` holds from now until the next change already recorded; `correct` changes the whole stretch that contains now, from its start. So a control has to say how far it reaches, and for this the view gives the start and end of the present stretch of each field an action changes.
- **The default of `on_change`** is `update` for a state table and `correct` for the others. With `correct` as the default there, changing a target set three months ago from A to B would turn the past three months into B as well.
- **`set` is for `enum` and `boolean` fields only**, and its intent is always `update`.
- **`edit`** writes only the fields the person changed, with the intent as in section 1: filling a field shown empty is an `update`, an existing value follows `on_change`.
- **A field of `entity_key` cannot be changed**: that would change which one the row is.
- **The text of a control is put together by the components from the view**, such as "Set status to done", not written by an Agent. Enum values have no display names and are shown as they are.
- **The person sees every field written to an existing row**: `set` writes one field, and the control says which field and what it becomes; `edit` writes only what the person changed in the form. An action cannot be set up to write other fields along with a click, such as the date of completion: these values are recorded as given by the person, which one they did not see is not.
- **When it is not enabled, or the person may not write, the list is shown all the same**, without the actions.

**Checked on saving**, reported as `action_invalid` as in section 1; when one fails now, the block is `unavailable`:

| `reason` | When |
|---|---|
| `table` | The table does not exist, or is a derived table or an external read-only one |
| `field` | A field used does not exist; an action changes a source key field, a `ref` field or a field of `entity_key` |
| `value` | The value of `to` is not one of the field's |
| `where` | The field, comparison and value of a condition do not fit |
| `show` | `show` has neither a required `text` or `date` field nor a field of `entity_key`: one cannot tell which row it is |
| `action` | Two actions have the same name; `set` is used on another type |

**Running** (section 3):

- The page sends the hash seen, the name of the action, the target row and its `ver`; the value picked where the person chooses, and the fields changed for `edit`. There are no dates to send; for a state table, the start of the stretch shown goes with each field to change.
- What step 4 checks is that the target row still meets `where`; otherwise `row_gone`. The order and `limit` are not checked: other rows coming and going do not affect this one.
- **When the stretch has changed**: in a state table a value also changes as time passes, while `ver` does not. "done from the 20th" was recorded earlier, the page was opened on the 19th and shows todo, and the person clicks on the 20th: the write would land on another stretch. So when the present stretch of a field to change starts elsewhere than the page sent, the run is refused as `span_changed`, with the new view; what was filled in stays.
- The refusals are `changed`, `not_enabled`, `unavailable`, `row_gone` and `span_changed` only.
- **A request that is itself wrong** also covers: no action of that name; a value that has to be sent is missing, or one the action does not take is there; the value picked is not one of the field's; `edit` with no field changed; `date` given to `artifact.action_view` or to an undo, since a list is not of a day.
- **The source**: the target value of `set` and the values changed by `edit` are recorded as given by the person, also when `to` was set by the Agent: clicking it is deciding on that value.

**After a write**, the row stays where it is, even when it no longer meets `where`, with only undo beside it. An automatic refresh does not take it away (this very write sets one off); it goes when the person refreshes or opens the page again. If it went at once, a second click would land on another row.

- Its undo uses the record in the result of the run, not the latest 3: after clicking several rows, 3 are not enough.
- **The view in the result is read after the write has committed**, and is left out when reading it times out; what was written is not reported as failed for that.
- **A wrong click is undone, not clicked back.** In a state table kept by day, changing the same field a second time on one day erases that day's change and needs confirmation; the page shows it as waiting for confirmation, and says this.

**Reading the list scans a table**, so unlike `record` it counts towards the time budget of an evaluation ([`03-evaluation.md`](03-evaluation.md) §4); a block that runs out of it is `unavailable` (`timeout`), and the others are not affected. This is for the moment only: it stays enabled, and a run on a row already shown goes ahead, since it checks that row alone.

**It also counts towards the size limit of the whole response** (4 MiB). Beyond it fewer rows are given, with `more_rows`; a single value is never cut: a cut value used to fill in the form would shorten the original on saving.

```ts
interface WorklistView {
  type: "worklist";
  block: BlockId;
  state: "enabled" | "needs_enable" | "read_only" | "unavailable";
  unavailable?: { reason: "source_removed" | "timeout" | "table" | "field" | "value" | "where" | "show" | "action"; field?: FieldName };
  enabled_before?: true;
  hash?: string;
  table: { name: string; label?: Record<string, UntrustedText> };
  fields: Array<{                      // every field that show, where and the actions use
    field: FieldName; label?: Record<string, UntrustedText>;
    type: FieldType; unit?: string; values?: string[]; required: boolean;
    min?: string; max?: string; scale?: number;
  }>;
  show: FieldName[];
  where: WorklistBlock["where"];
  order: WorklistBlock["order"];
  limit: number;
  actions: WorklistAction[];
  timezone: string;
  rows: Array<{ row?: RowId; entity?: EntityId; ver: Ver; values: Values;
                spans?: Record<FieldName, { from?: string; to?: string }> }>;   // entity and spans for a state table, row for the others; values has every field in fields, spans the present stretch of the fields an action changes, also when the field is empty
  more_rows?: true;
  recent: ActionEntry[];
}

interface WorklistRunParams {
  hash: string;
  action: string;                      // WorklistAction.name
  target: { row?: RowId; entity?: EntityId; ver: Ver };   // only one of row and entity
  spans?: Record<FieldName, { from?: string }>;   // required for a state table: for each field to change, the start of the stretch shown, as in the view
  value?: Value;                       // required with choose, not accepted otherwise
  values?: Array<{ field: FieldName; value: unknown; was_empty: boolean }>;   // required with edit, not accepted otherwise
}
```

## 7. What is not offered

Action blocks do not offer the writes below, and the event format of a write from a page does not accept their keys ([`../09-event-format.md`](../09-event-format.md) §5.6). The reasons are in the decision records [`artifact-actions.md`](../../zh-CN/process/decisions/artifact-actions.md), section 10, and [`page-action-source.md`](../../zh-CN/process/decisions/page-action-source.md), section 4 (both in Chinese).

- **A write with a start or an end**, such as "the target is B from next Monday": there is no place yet to record who gave the interval.
- **A new entity of a state table**: it needs `entity_key`, which is content; with both segments of the source carrying it, deleting one would leave it in the other.
- **A write by source key**: source keys are for syncing and carry no `ver`, so they would not catch what others changed since the page was opened.
- **Two rows that refer to each other in one write**: this needs a temporary name. Adding a row under an existing one is not concerned, as the value of a `ref` is that row's ID; it is not offered yet either.
