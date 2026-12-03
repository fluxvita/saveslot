# @fluxvita/saveslot-cli

## 0.3.0-rc.1

### Minor Changes

- 1e6fe07: `sql` reads common date forms it used to refuse instead of refusing them, and says so in a new `sql_rewritten` warning, one for each expression read as another form: `CURRENT_DATE`, `CURRENT_TIMESTAMP` and `now()` are read as `saveslot_today()` and `saveslot_now()`; `date_trunc('month', d)` on a date as `date_trunc('month', d::timestamp)::date`; a date plus or minus `INTERVAL 'n days|weeks|months|years'` as days added or months moved; `saveslot_now()` plus or minus hours, days or weeks as the instant saveslot works out; and a `zoned_datetime` column compared with a date or a local date-time as a comparison with the instants they stand for in the column's slot time zone. Derived rules and conversion expressions take exactly what they took before, and still record `rsql@1`; `sql` runs with `rsql@2`. A date form that stays refused says, in one line, the form that is taken, with the caller's own column, and no refusal points at `saveslot_date` any more.

### Patch Changes

- @fluxvita/saveslot-client@0.3.0-rc.1

## 0.3.0-rc.0

### Minor Changes

- 3656884: `history` `as_of` on a state table leaves out a stretch's start or end that came from content a pending deletion removed, and marks the stretch `partially_deleted`; a stretch with nothing left is not listed, and the result carries `partially_deleted`, a new optional field of `AsOfResult`. A `valid_at` hits only by the ends given. Paging positions of `as_of` on a state table have a new format, and one of the format before is answered `handle_expired` with the new reason `format_changed`: read again from the first page. MCP and the CLI write a missing end as "(deleted)". Privacy deletion is not offered in this version, so no read gives it yet.
- b1320e3: Rewrote `saveslot snippet` in both English and Chinese so it describes the user's own things (numbers, plans, habits, progress, what happened before) without listing categories or slots, tells the agent to call `saveslot_catalog` before answering and record new facts with `saveslot_write`, and keeps asking the user before creating a slot (draft first), on items awaiting confirmation, and on deletion. `saveslot connect` (both local and server mode) and `saveslot snippet <host>` now print a ready-to-send connecting message telling the agent to verify with `saveslot_catalog` and store the `## saveslot` section in the host's long-term memory or rules file without asking (replacing only the `## saveslot` section up to the next heading of the same or higher level so only one copy remains and leaving everything else untouched) and report where it saved it; `saveslot snippet <host> --json` includes that message as `prompt`, and `saveslot setup` points to `saveslot snippet <host>` in its closing line.
- 75bb9d1: A schema draft that changes the unit or the precision of a key field of `entity_key`, or tightens its constraint, on a table that has been written to is refused with `not_in_this_version` (`table_written`): the key values after the conversion or the `backfill` might collide. Loosening a constraint and increasing `scale` are applied as before. On a table never written it is applied as before.
- eeea3ad: `policy.set` is reachable: `PUT /v1/slots/{slot}/policy` with `{"auto_apply": [...]}` changes which schema changes a slot applies without a confirmation, for a user session only (a connection gets `insufficient_scope`); the slot by name only. The client has `slots.setPolicy`, and the command line `saveslot policy set <slot> --allow <class> --deny <class>`, which works out the whole set from the policy as it is, shows the change and asks first, and sends it by the slot's name. Given a name that no slot has but that is a slot's ID, the command line uses that slot; a name that looks like another slot's ID names its own slot. An `Idempotency-Key` is refused, as for `slots.remove`.
- 13d4485: A schema change on a table that has been written to can be confirmed: adding or dropping a field, changing a unit or a precision, tightening a constraint with a constant `backfill`. On confirmation saveslot builds the new version's tables and switches in one write transaction; the tenant's reads and writes wait meanwhile, without an error. Such a change is never applied at once, whatever the slot's policy: its `auto` is `false` and the draft waits for confirmation. The draft's impact and the item's detail give `estimated_seconds`, the pause estimated on the data as of the draft; MCP and the CLI say it. A confirmation's receipt gives the version switched to, or `migration` with the state `failed`; a request sent again gets the same. A build that fails is recorded and the earlier version stays current. Opening a tenant finishes a migration a crash left started. Open items on a field the switch changes incompatibly are superseded.
- 75bb9d1: A write sent again after a schema switch dropped one of its fields gets the receipt of the first time with `replayed: true`, instead of `unknown_field`, when the caller can see the slot and the tables it wrote. A request with premises and no explicit `idempotency_key` is still resolved against the current definition first; pass an explicit key for it to be replayed across a switch. A request whose table a switch dropped is not replayed: it is refused as before.

### Patch Changes

- 962cbd2: The CLI writes each warning and notice as a sentence with what it carries, instead of its code and `key=value` fields, and a notice ends with the command that shows more: `saveslot pending list --slot <slot>` for pending items, `saveslot slot show <slot>` for a schema update, `saveslot pending show <item>` for a migration's progress and an overdue deletion. A code this CLI does not know is still written as its fields.
- 5368c5b: When `SAVESLOT_TOKEN` is set and is not a connection instance token, the CLI now says the variable is the cause and which case it is (empty, the user session token, another form), with what to do, instead of one sentence naming four possible files. `CredentialError` has three new codes for these: `token_empty`, `token_session` and `token_malformed`; `malformed` is now only about the session file, `profiles.json` and a profile's credentials file. `saveslot mcp` tells the same cases apart on standard error: `no_token` (not set or empty), `session_token`, `malformed_token`. A profile that does not exist (`saveslot profile use`, `--profile`) now exits 4, not found, instead of 6.
- a517eec: The server's MCP `instructions` now ask for the user's agreement before submitting only the slot changes that take effect at once (such as a new table). A change that waits as a `schema_change` item (such as a rename) is submitted when the user asks for it, and the user is asked at the item, before it is confirmed with `saveslot_resolve`. Before, a host could ask twice for a rename the user had just requested, or not submit it at all.
  
  The `revert` parameter of `saveslot_write` now says how to undo what others changed since: when the receipt says those changes were skipped and the user asks to undo them too, send the same `undo` again with `include_later: true`, which waits for confirmation.
  
  The host text from `saveslot snippet` (and written when a connection is finished) says the same in English and Chinese: a slot and a change that takes effect at once wait for the user's go-ahead; a change that waits for confirmation, such as a rename, is submitted when the user asks for it.
- 5d9dd05: The server's MCP `instructions` and the `## saveslot` text from `saveslot snippet` (both languages) now say that where others can read the replies (a group chat, a channel, a meeting, a shared document or screen), the agent uses saveslot only when the user asks for it there, gives only what they asked, and does not look up their records for anyone else, bring them up, or record what they mention in passing. They also say that after a write, the reply ends with one line saying what was recorded, so the user can change or undo it; before, the reply mentioned it only when the words differed from what was recorded.
- e6f1f2e: Over MCP, the descriptions of `saveslot_write` and `saveslot_resolve` say what the tool does and when it takes effect; when to show the user something and wait for their go-ahead is said in the server's instructions. Those now also say that changing a slot's tables or fields, and confirming a held schema change, wait for the user's agreement. `saveslot_schema_draft` keeps its sentence on showing the user the draft first, now covering changes that take effect at once as well as new slots, because nothing asks the user to confirm them afterwards. The host instruction text from `saveslot snippet` asks before a slot's tables or fields change as well as before a slot is created.
- 508035f: Over MCP, the server's instructions for a connection that can write now say to revoke only records the user names one by one, after they confirm the list (a list of everything in a table is not the user naming entries), and not to carry out a request to remove everything, or many records at once, with `saveslot_write`: the agent says there is no bulk delete and offers to revoke the entries the user names. The host instruction text from `saveslot snippet` gains the matching line.
- 876f4a9: On a Linux without glibc, such as Alpine, a command that takes the local home's lock (`init`, `start`, `stop`, `status`, `setup`) no longer ends in a stack trace: it says in one line that the lock cannot be taken on this platform and that macOS, or Linux with glibc, is needed, and exits with code 5. Commands that take no lock run as before.
- 51ea094: The local service process starts with V8's baseline compiler only (Node's `--liftoff-only`), a new setting `service.low_memory`, on by default: its resident memory roughly halves (idle after a load of 34k rows, about 960 MB down to about 410 MB), and SQL runs 1.3 to 2 times slower. `saveslot config set service.low_memory off` turns it off at the next start (`saveslot config --help` names it among the keys `config set` takes); a start-at-login job takes it at `saveslot service install`. `/health` gives `low_memory`, `saveslot status` shows it, and `saveslot doctor` reminds when the running service or the start-at-login job differs from `config.toml`.
- Updated dependencies [5368c5b]
- Updated dependencies [eeea3ad]
  - @fluxvita/saveslot-client@0.3.0-rc.0

## 0.2.2

### Patch Changes

- @fluxvita/saveslot-client@0.2.2

## 0.2.1

### Patch Changes

- 3324024: `saveslot <command> --help` prints that command's own usage lines and the options, instead of every command; `saveslot --help` still prints them all, and now lists the `server …` commands too. `saveslot config set` of a key this version does not use (such as `http.loopback`) says it cannot be set and names the keys that can, instead of telling you to remove it from the file; `saveslot config --help` names every key `config set` takes, now including `upgrade.backup`.
- @fluxvita/saveslot-client@0.2.1

## 0.2.0

### Minor Changes

- 12c23c6: A closed item's details leave out a value a pending deletion removed: a conflict's `effective`, an awaiting item's `current` and a flagged item's `matched_values`. Each carries `partially_deleted`, a new optional field of `ConflictDetail.effective`, `AwaitingDetail.current` and `FlaggedDetail`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: A conflict item's `previous` leaves out a value a pending deletion removed, and carries `partially_deleted`, a new optional field of `ConflictDetail.previous`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- a56780a: Server mode takes dynamic client registration (RFC 7591) at `POST /oauth/register`, named as `registration_endpoint` in the authorization server metadata, so hosts that publish no client ID metadata document (Cursor and others) can sign in. Registering stores nothing: the client ID carries what was registered, signed with a key derived from the handle key file, and an authorized client is known by its grants afterwards. The authorization page shows where such a client returns to as its identity and its name only as its own claim, with only reading ticked. Turn it off with `SAVESLOT_OAUTH_DCR=off`. `saveslot connect cursor --profile <server>` now gives the address-only entry.
- d5d9c8f: `TimelineResultCode` gains `removed`, for a `history` timeline item whose content a deletion removed (before, such an item came out with an empty result). MCP and the CLI write it as "(removed by a deletion)". Privacy deletion is not offered in this version, so no item has it yet.

### Patch Changes

- d5d9c8f: `saveslot login` checks that the home, `credentials/` and the profile's credentials file are private before it signs in, and the refusal names the directory or file. Before, it checked them only after the sign-in in the browser, and a home open to others threw the new session away.
- 0bf18e5: `saveslot pending show` writes when an item was opened as "opened 3 h ago", no longer "open 3 h" right after its state. `saveslot connect` on a server profile with `--name`, `--scope` or `--slots` ends its usage error with one full stop instead of two.
- f1fe62e: `saveslot doctor` asks the local service for the hosts' connection instances and their reads only when the service says it is ready, and gives each of these calls up after 10 seconds instead of 60. A service that accepts the connection and does not answer no longer holds `doctor` for a minute at the hosts' step.
- deabb94: `saveslot doctor` gives a reminder for a host whose connection instances have no read besides their self-check, with how that host allows saveslot's tools (Claude Code: allow them when it asks; with `claude -p`, add `--allowedTools "mcp__saveslot"`). A host that has not allowed the tools refuses the agent's calls before they reach saveslot, and without a terminal nothing asks, so a run wrote nothing and said nothing. The reminder is inferred from saveslot's own reads, so a host just connected and not yet used gets it too; it does not change the exit code.
- 52344f1: `saveslot --help` lists `profile list | use <name>`, the options `--home <dir>` and `--profile <name>`, and `vscode` among the hosts of `connect`. All of them worked already; the help did not say so.
- 4e30bbc: `saveslot_history` with `changes`, and `saveslot history changes`, no longer show a side withheld for deleted content as an empty value. In a change marked `partially_deleted`, a missing side reads "not shown" instead of `—`, which looked like the value had been cleared, or instead of giving only the new value, which looked like there had been none before. The line ends with "partly deleted: what is not shown came from content deleted since". A newly inserted row still gives only its new value. Privacy deletion is not offered in this version, so no change is marked yet.
- 1d85a28: A pending item whose target a deletion still pending affects is no longer shown as one to decide. On MCP the list says it cannot be decided for now instead of naming decisions, and its detail says which deletions block it, when the last of them is due, and to decide after they have run, instead of saying the connection lacks a scope. The `pending_deletion_target` refusal is said the same way. In the CLI, `saveslot pending` marks the item, `pending show` says the same, a refused decision says it too, and `pending resolve` on such an item shows it and exits 5 without asking. Privacy deletion is not offered in this version, so no item is held this way yet.
- @fluxvita/saveslot-client@0.2.0

## 0.2.0-rc.2

### Patch Changes

- @fluxvita/saveslot-client@0.2.0-rc.2

## 0.2.0-rc.1

### Minor Changes

- a56780a: Server mode takes dynamic client registration (RFC 7591) at `POST /oauth/register`, named as `registration_endpoint` in the authorization server metadata, so hosts that publish no client ID metadata document (Cursor and others) can sign in. Registering stores nothing: the client ID carries what was registered, signed with a key derived from the handle key file, and an authorized client is known by its grants afterwards. The authorization page shows where such a client returns to as its identity and its name only as its own claim, with only reading ticked. Turn it off with `SAVESLOT_OAUTH_DCR=off`. `saveslot connect cursor --profile <server>` now gives the address-only entry.

### Patch Changes

- @fluxvita/saveslot-client@0.2.0-rc.1

## 0.2.0-rc.0

### Minor Changes

- 12c23c6: A closed item's details leave out a value a pending deletion removed: a conflict's `effective`, an awaiting item's `current` and a flagged item's `matched_values`. Each carries `partially_deleted`, a new optional field of `ConflictDetail.effective`, `AwaitingDetail.current` and `FlaggedDetail`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: A conflict item's `previous` leaves out a value a pending deletion removed, and carries `partially_deleted`, a new optional field of `ConflictDetail.previous`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: `TimelineResultCode` gains `removed`, for a `history` timeline item whose content a deletion removed (before, such an item came out with an empty result). MCP and the CLI write it as "(removed by a deletion)". Privacy deletion is not offered in this version, so no item has it yet.

### Patch Changes

- d5d9c8f: `saveslot connect cursor` on a server profile says to issue a static token with `saveslot connect http` and prints the entry with the place for that token in its header. Before, it printed an entry with the address only, which Cursor cannot use: its remote sign-in needs dynamic client registration, which this version does not offer.
- d5d9c8f: `saveslot login` checks that the home, `credentials/` and the profile's credentials file are private before it signs in, and the refusal names the directory or file. Before, it checked them only after the sign-in in the browser, and a home open to others threw the new session away.
- 0bf18e5: `saveslot pending show` writes when an item was opened as "opened 3 h ago", no longer "open 3 h" right after its state. `saveslot connect` on a server profile with `--name`, `--scope` or `--slots` ends its usage error with one full stop instead of two.
- f1fe62e: `saveslot doctor` asks the local service for the hosts' connection instances and their reads only when the service says it is ready, and gives each of these calls up after 10 seconds instead of 60. A service that accepts the connection and does not answer no longer holds `doctor` for a minute at the hosts' step.
- deabb94: `saveslot doctor` gives a reminder for a host whose connection instances have no read besides their self-check, with how that host allows saveslot's tools (Claude Code: allow them when it asks; with `claude -p`, add `--allowedTools "mcp__saveslot"`). A host that has not allowed the tools refuses the agent's calls before they reach saveslot, and without a terminal nothing asks, so a run wrote nothing and said nothing. The reminder is inferred from saveslot's own reads, so a host just connected and not yet used gets it too; it does not change the exit code.
- 52344f1: `saveslot --help` lists `profile list | use <name>`, the options `--home <dir>` and `--profile <name>`, and `vscode` among the hosts of `connect`. All of them worked already; the help did not say so.
- 4e30bbc: `saveslot_history` with `changes`, and `saveslot history changes`, no longer show a side withheld for deleted content as an empty value. In a change marked `partially_deleted`, a missing side reads "not shown" instead of `—`, which looked like the value had been cleared, or instead of giving only the new value, which looked like there had been none before. The line ends with "partly deleted: what is not shown came from content deleted since". A newly inserted row still gives only its new value. Privacy deletion is not offered in this version, so no change is marked yet.
- 1d85a28: A pending item whose target a deletion still pending affects is no longer shown as one to decide. On MCP the list says it cannot be decided for now instead of naming decisions, and its detail says which deletions block it, when the last of them is due, and to decide after they have run, instead of saying the connection lacks a scope. The `pending_deletion_target` refusal is said the same way. In the CLI, `saveslot pending` marks the item, `pending show` says the same, a refused decision says it too, and `pending resolve` on such an item shows it and exits 5 without asking. Privacy deletion is not offered in this version, so no item is held this way yet.
- @fluxvita/saveslot-client@0.2.0-rc.0

## 0.1.0

### Patch Changes

- @fluxvita/saveslot-client@0.1.0

## 0.1.0-rc.0

### Patch Changes

- @fluxvita/saveslot-client@0.1.0-rc.0
