# SaveSlot · Artifact · 05 Writing data on the page

English · [简体中文](../../zh-CN/spec/12-artifacts/05-actions.md)

> A person records data in the viewer directly, without an Agent relaying it. An action is written into the Spec by an Agent like any other block; it takes effect only once the person has enabled it, and writes as that person. Why it is done this way is in the decision record [`../../zh-CN/process/decisions/artifact-actions.md`](../../zh-CN/process/decisions/artifact-actions.md) (in Chinese).

An **action block** is a block that can write data. This version has one, `record`.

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
- **Changing an existing row writes only the fields the person changed**; the fields of `match`, `const`, `today` and `now` are not written.
- **The intent**: filling a field that was shown empty is an `update`; changing an existing value follows `on_change`. Whether it is empty goes by the version the person saw. When both occur, they are two ops of one request with the same `ver`.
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
- **Bound to the content**: what is kept is the block's **content hash**, and the block is enabled only while its hash now equals the one kept. Only the latest is kept for each person and block; disabling deletes it.
- **The hash covers the whole resolved block, except title, width and whether it is shown.** Tables and fields enter it by ID, with their types and units and the names shown: display names in every language, or the name of the table or field where there is none. So a change of type, of unit or of a name shown, or a field deleted and made again under the same name, has to be enabled again; renaming a field that has a display name does not.
- **The request to enable carries the hash the person saw**; when it differs from the one now, it is refused with the new view. Comparing and keeping are in one transaction.
- **Before enabling, everything the hash covers is shown**, in the server's words: which table is written, where the value of each field comes from, what the fixed values are, and how an existing row is found.
- **It is checked again at every run.** After disabling, a retry that had not written yet no longer writes; one that had still gets its result.
- **A web session cannot add or change an action block**: in the result of `artifact.update` and `artifact.restore`, each action block, apart from title, width and whether it is shown, has to be the same as the block with the same `id` in `base_rev`; one that differs or is new is refused (`invalid_argument`, `actions_need_agent`). They are compared as the query part is ([`../04-contract.md`](../04-contract.md) §18). Removing and moving are allowed.
- **No reverification is asked for.** The risk that remains: a script injected into the viewer could enable actions a Spec already has, fill them in and click for the person, but could not add an action; everything it writes stays in the history and can be undone.
- **When a table or field changes**: a block whose table or field was deleted is `unavailable`, says why, and cannot be filled in. The health check reports such a block as `action_invalid`, and the `affected_artifacts` of a schema draft's receipt count the tables and fields of action blocks too ([`04-lifecycle.md`](04-lifecycle.md) §5).

## 3. Running

The page sends: the block's ID, the hash seen, an idempotency key, the date and whether the person touched it, the row picked with its `ver` (or "no row"), the fields the person changed with their new values, and for each of these whether it was shown empty. Fields not changed are not sent. The page sends neither the table's name nor the intent of a field.

The server, in one write transaction ([`../02-architecture.md`](../02-architecture.md) §4 "The internal entry for writes from a page"), in this order:

1. checks the caller: `saveslot.write` on the slot, the slot in their range, the Artifact still there;
2. looks the idempotency key up in the records of actions, and answers from the record when it is there; with other content, `idempotency_key_reuse`;
3. checks that the hash seen, the hash now and the hash kept on enabling are the same;
4. checks the date; with `match`, looks for the row again by its condition;
5. writes as the person;
6. writes the record of the action, and commits.

- **Dates**: the server works out "today" in the slot's time zone, at the instant the request arrived. A default date the person did not touch must still be today, or the run is refused; a date they picked is not affected. The date of `match` cannot be in the future; other dates follow the field's own rules.
- **When the row has changed**: the person saw "no row" and there is one now: refused, with the new view. When they picked a row, it is written as long as it still meets `match`, whatever other row has appeared; an old `ver` goes by the conflict rules.
- **Clearing** an optional field is the value `null`; a required field cannot be cleared.
- **The page makes the idempotency key when the control becomes usable**, and a new one only after a definite result. The key given to the kernel is computed by the server from the principal, the Artifact, the block and the page's key. When no answer came, the page locks the input and retries with the same key; after 24 hours it no longer retries with it.
- **The source**: the head event records the Artifact and the revision. Values the person filled in, picked or cleared are recorded as given by them; `const`, `today`, `now` and a default date not touched, as preset ([`../09-event-format.md`](../09-event-format.md)).

**A refusal** writes no data. It is `action_refused`, with a `reason` and the view now; whoever may not see the block gets no view:

| `reason` | When | The page |
|---|---|---|
| `changed` | The block's content differs from what the person saw | Shows the new content, to be enabled again; what was filled in stays |
| `not_enabled` | Not enabled, or disabled since | Shows "Enable" |
| `date_passed` | A default date not touched is no longer today | Asks which day to write to; what was filled in stays |
| `future_date` | The date of `match` is in the future | Marks the date |
| `row_appeared` | The person saw no row and there is one now | Shows that row; what was filled in stays |
| `row_gone` | The row picked is revoked, in the grace period of a deletion, or no longer meets `match` | Shows the rows there are now |

A value that breaks a rule of its field is `validation_failed`, as with `write`, naming the field.

## 4. Records of actions, and undo

**The records of actions** are in the application-layer storage (`artifact_actions`) and commit in the same transaction as the data. A record has: the Artifact, the block, the principal, the operation number, the restore count, the row ID, the instant, the result code of each field, item IDs, what became of an undo, and keyed hashes of the idempotency key and of the request's content. **It has no value.**

- The latest 20 are kept for each person and block; those within the idempotency window (25 hours) are not dropped for that limit. After the window, the hashes of the key and of the request are deleted.
- They go with the Artifact when it is deleted, and with the slot when it is removed or deleted whole. A privacy deletion of single data does not clear them: the row ID, operation number, instant and block ID stay until the record is pushed out, and the deletion preview lists this under what will not be deleted.
- After a restore from a backup, records with another restore count cannot be undone and are not used to look keys up.

**Each block lists the latest 3 the person wrote themselves**, also after a reload. The values are read from the rows, not from the records. Each shows one state:

| State | When | Can be undone |
|---|---|---|
| Written | At least one field took effect | Yes |
| No change | Every field equals the value there | No |
| Waiting for confirmation, or in conflict | No field took effect, an item was opened; links to it | No, it is handled in the item |
| Undo waiting for confirmation | The undo went to confirmation; links to it | Not a second time |
| Undone | Undone here or elsewhere | No |
| Changed since | The row was written again later, and undoing would touch other changes; links to the history | No |

When some fields took effect it counts as written, and the block says which fields are waiting.

- **Undo uses the same entry**, with an idempotency key of its own, and names only the record. Checked: the person wrote it themselves, it belongs to this Artifact, the restore count is the same. The block need not be enabled or still be there.
- **A change is undone by `revert: {undo}`; a new row by `revoke`**, and then the row's `ver` must still be the one that write gave.
- **Only an undo that took effect is marked undone.** When other rows already refer to a new row, revoking it needs confirmation: the item's ID is kept, and the state is read from the item. Confirmed, it is undone; rejected, it is written again and can be undone again; superseded, because the row was written meanwhile, it is changed since.
- An undo with a new key of a record already undone or waiting is answered with its state, without an error and without another item. An undo cannot itself be undone on the page.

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
interface RecordView {
  block: BlockId;
  state: "enabled" | "needs_enable" | "read_only" | "unavailable";   // read_only: no permission to write; unavailable: a table or field is gone, or the slot is frozen
  hash?: string;                       // absent when unavailable
  table: { name: string; label?: Record<string, UntrustedText> };
  fields: Array<{
    field: FieldName; label?: Record<string, UntrustedText>;
    type: FieldType; unit?: string; values?: string[]; required: boolean;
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
  id: string; at: Instant; row?: RowId;
  state: "written" | "unchanged" | "waiting" | "conflict" | "undo_waiting" | "undone" | "changed_since";
  values?: Values;                     // read now; absent when the row cannot be read
  pending?: Array<{ field: FieldName; item: ItemId }>;
  item?: ItemId;
}

interface ActionRunParams {
  hash: string;
  key: string;                         // the idempotency key
  date?: { value: DateStr; touched: boolean };
  row?: { row: RowId; ver: Ver } | null;   // required with match; null: the person saw no row
  values: Array<{ field: FieldName; value: unknown; was_empty?: boolean }>;   // was_empty is required when an existing row is changed
}

interface ActionUndoParams { entry: string; key: string }

/** The result of run and undo. */
interface ActionResult extends CommonResult {
  entry: ActionEntry;
  view?: RecordView;                   // the view now; absent when the block is gone
  replayed?: true;
}
```

- **An evaluation brings the views**: for a web session the result of `artifact.evaluate` has `actions`, the view of each action block shown, by block ID, and it is part of the `etag`. Other callers do not get it.
- **A refresh does not overwrite what is being filled in**: when the row below has changed the page says so, and saving goes by the `ver` the person saw and the conflict rules.
- **The components only emit events** and call nothing themselves; when a host page does not take them, `record` is not shown ([`../13-web-viewer/04-host-components.md`](../13-web-viewer/04-host-components.md)).
