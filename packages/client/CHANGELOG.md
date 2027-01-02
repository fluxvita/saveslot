# @fluxvita/saveslot-client

## 0.7.3

### Patch Changes

- d093e92: `saveslot verify --covered` lists the periods where a deletion let a value chosen in a conflict stand over another value that was written, also for deletions carried out long ago. Versions up to 0.7.1 could do so on days where the later value should have stayed. None of the periods is wrong for being listed: each gives both values, and you decide. Where it is certain that the deletion covered the other value, the command that writes it again is given too. Once a deletion was carried out that can no longer be told; those periods are listed apart, without a command. `saveslot verify` by itself mentions only some of these periods, the certain ones: if you deleted something, lately or long ago, run it with `--covered` once. Nothing is changed.
- Updated dependencies [ae972cd]
- Updated dependencies [213162f]
- Updated dependencies [b01ef47]
- Updated dependencies [d093e92]
- Updated dependencies [ebe2f90]
- Updated dependencies [49c3b37]
  - @fluxvita/saveslot-contract@0.7.3

## 0.7.2

### Patch Changes

- Updated dependencies [4893375]
- Updated dependencies [59b7f52]
  - @fluxvita/saveslot-contract@0.7.2

## 0.7.1

### Patch Changes

- 99c49f9: An Artifact is shared in one dialog of the web viewer, and what is done there takes effect at once: add a person by email address, or let anyone with the link see it; copy the link or reset it; remove a person; see what changed when it is paused, and resume it. Nobody accepts an invitation any more, and nothing has to be confirmed a second time. The page of an Artifact says who can see it, the list marks the public ones, and `/artifacts/{id}#share` opens the dialog.
  
  On the command line, `saveslot artifact share` now opens that dialog instead of making an invitation: an agent can run a command too, so a command gives access to nobody. It takes `--print` in place of `--yes`, and exits with 4 on a server without the web viewer: such a deployment can no longer add shares, only list and remove them. `saveslot artifact unpublish` is new, `saveslot artifact unshare` takes a share only, and `saveslot artifact share-confirm` is gone. The client has `artifacts.unpublish`, and no longer `artifacts.invite` and `artifacts.confirmShare`; the types of an invitation to an Artifact are gone from the contract; `artifact.shares` still has `invitations`, always empty, for the command line of 0.7.0. An invitation or a confirmation of one still waiting from before the upgrade is listed by `saveslot approve`, and can only be rejected.
- 99c49f9: Server mode: what is shared opens on a page of its own, `/s/`, for anyone with the link of a public Artifact and, once signed in, for the people it was shared with. The page runs in a sandbox: it cannot reach the visitor's session or act for them. The former page `/shared/…` is gone.
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
  - @fluxvita/saveslot-contract@0.7.1

## 0.7.0

### Minor Changes

- 4d9ff4a: A web session may now ask to issue a connection, widen a connection's slot range, change a slot's policy and export. None of them is carried out for the page: the server records the operation with its parameters and answers 403 `reverification_required`, and the person confirms that record on the command line with `saveslot approve`, in local mode and in server mode. The result (a token, the exported file) goes to the command line and never to the page. One not confirmed within 10 minutes expires, and signing out of the viewer voids what that session asked for. In server mode the control database gets the table `pending_operations`, in the same upgrade of remote authorization 5 to 6 as the sign-in instants. `saveslot server web revoke-all` also voids every operation that waits, and says how many.
- fb3f694: **Breaking for TypeScript callers**: `WriteResult` and `ResolveResult` are now unions told apart by `replayed`: `FirstWriteResult | ReplayedWriteResult`, `FirstResolveResult | ReplayedResolveResult`. The JSON is the same as before. A receipt given again (`replayed: true`) could already lack what a deletion took since; the types now say so. What to change:
  
  - Look at `replayed` before reading, in `fields`, the `item`, `effective`, `current_ver`, `previous` or `impact` of a candidate or a part awaiting confirmation, or the `valid` of a part: in a replayed receipt each may be absent. After `if (r.replayed === true) …`, what is left is a first receipt, with these keys as they were.
  - An entry of `ops` that is only `{ op_index }`, and `original_deleted`, are in a replayed receipt only. In a first receipt every entry of `ops` is an `OpResult`.
  - `interface X extends WriteResult` no longer compiles, as an interface cannot extend a union: write `type X = WriteResult & { … }`, or extend one of the two. The same for `ResolveResult`.
  
  `ReplayedOpResult` and `ReplayedFieldResult` are the types of an op's and a field's result in a replayed receipt.
- 487afce: In server mode, you can share one Artifact with another account of the same deployment. `saveslot artifact share` shows which columns that account would see and gives an invitation link, once. When the person has accepted it, `saveslot artifact share-confirm` shows who it is, with a short code to compare with theirs, and shares it. They see live results and never the SQL, the slot or any other Artifact. `saveslot artifact shares` lists what is shared, and `saveslot artifact unshare` ends it at once.
  
  - A share is paused when what it covers changes: a query, a parameter, a bound column, or the definition of a table it reads. `share-confirm` shows the change, with the SQL before and after, and resumes it.
  - One asked for in the web viewer or in the deployer's front end waits until you confirm it on the confirmation page or with `saveslot approve`.
  - What the other account views is in your read records, marked with the share. It does not count as read by you.
  - The preview and the receipt of a deletion say with how many accounts an Artifact that reads the slot is shared.
  
  The operations are `artifact.share_invite`, `artifact.shares`, `artifact.share_confirm`, `artifact.unshare`, `shared.list` and `shared.evaluate`, for user sessions and web sessions only: a connection cannot share. In local mode they answer `not_in_this_version`.
- e745430: `saveslot verify` now lists values that read as something other than what the log gives, and `saveslot verify --repair` shows each one as it is and as it should be, and puts them all right once you confirm. Two kinds are left by earlier versions: totals of a derived table imported before 0.6.2 from a log with a deletion carried out, and rows whose unit or decimal places changed while a deletion was pending that was then cancelled, on 0.6.0 or earlier (5 kg read as 5 g). If either may have happened to you, run `saveslot verify` after the upgrade, and put the values right before you change the structure of the table: such a change fails while one of its rows is wrong. A row a pending deletion touches has to wait until that deletion is cancelled or carried out. A wrong row that makes the rule of a derived table fail is put right too, and the table is worked out after; until then it is named as not checked. Reads as of a moment before the repair still give what was read then. A connection that read one of the wrong values sees `possibly_affected` on that row afterwards.

### Patch Changes

- Updated dependencies [c69036f]
- Updated dependencies [8d6fa48]
- Updated dependencies [63901b8]
- Updated dependencies [f54a3f8]
- Updated dependencies [4d9ff4a]
- Updated dependencies [47398bd]
- Updated dependencies [3073c91]
- Updated dependencies [70a5997]
- Updated dependencies [f3f59ef]
- Updated dependencies [e152382]
- Updated dependencies [3a0f5ae]
- Updated dependencies [c3b94f3]
- Updated dependencies [7038233]
- Updated dependencies [0e028f4]
- Updated dependencies [b12c717]
- Updated dependencies [5c7b1d3]
- Updated dependencies [4dab32a]
- Updated dependencies [2492a01]
- Updated dependencies [fb3f694]
- Updated dependencies [28947e6]
- Updated dependencies [487afce]
- Updated dependencies [35b88ce]
- Updated dependencies [3f29ca1]
- Updated dependencies [e745430]
- Updated dependencies [c3b8823]
- Updated dependencies [351ed97]
  - @fluxvita/saveslot-contract@0.7.0

## 0.7.0-rc.1

### Minor Changes

- e745430: `saveslot verify` now lists values that read as something other than what the log gives, and `saveslot verify --repair` shows each one as it is and as it should be, and puts them all right once you confirm. Two kinds are left by earlier versions: totals of a derived table imported before 0.6.2 from a log with a deletion carried out, and rows whose unit or decimal places changed while a deletion was pending that was then cancelled, on 0.6.0 or earlier (5 kg read as 5 g). If either may have happened to you, run `saveslot verify` after the upgrade, and put the values right before you change the structure of the table: such a change fails while one of its rows is wrong. A row a pending deletion touches has to wait until that deletion is cancelled or carried out. A wrong row that makes the rule of a derived table fail is put right too, and the table is worked out after; until then it is named as not checked. Reads as of a moment before the repair still give what was read then. A connection that read one of the wrong values sees `possibly_affected` on that row afterwards.

### Patch Changes

- Updated dependencies [e152382]
- Updated dependencies [28947e6]
- Updated dependencies [e745430]
- Updated dependencies [351ed97]
  - @fluxvita/saveslot-contract@0.7.0-rc.1

## 0.7.0-rc.0

### Minor Changes

- 4d9ff4a: A web session may now ask to issue a connection, widen a connection's slot range, change a slot's policy and export. None of them is carried out for the page: the server records the operation with its parameters and answers 403 `reverification_required`, and the person confirms that record on the command line with `saveslot approve`, in local mode and in server mode. The result (a token, the exported file) goes to the command line and never to the page. One not confirmed within 10 minutes expires, and signing out of the viewer voids what that session asked for. In server mode the control database gets the table `pending_operations`, in the same upgrade of remote authorization 5 to 6 as the sign-in instants. `saveslot server web revoke-all` also voids every operation that waits, and says how many.
- fb3f694: **Breaking for TypeScript callers**: `WriteResult` and `ResolveResult` are now unions told apart by `replayed`: `FirstWriteResult | ReplayedWriteResult`, `FirstResolveResult | ReplayedResolveResult`. The JSON is the same as before. A receipt given again (`replayed: true`) could already lack what a deletion took since; the types now say so. What to change:
  
  - Look at `replayed` before reading, in `fields`, the `item`, `effective`, `current_ver`, `previous` or `impact` of a candidate or a part awaiting confirmation, or the `valid` of a part: in a replayed receipt each may be absent. After `if (r.replayed === true) …`, what is left is a first receipt, with these keys as they were.
  - An entry of `ops` that is only `{ op_index }`, and `original_deleted`, are in a replayed receipt only. In a first receipt every entry of `ops` is an `OpResult`.
  - `interface X extends WriteResult` no longer compiles, as an interface cannot extend a union: write `type X = WriteResult & { … }`, or extend one of the two. The same for `ResolveResult`.
  
  `ReplayedOpResult` and `ReplayedFieldResult` are the types of an op's and a field's result in a replayed receipt.
- 487afce: In server mode, you can share one Artifact with another account of the same deployment. `saveslot artifact share` shows which columns that account would see and gives an invitation link, once. When the person has accepted it, `saveslot artifact share-confirm` shows who it is, with a short code to compare with theirs, and shares it. They see live results and never the SQL, the slot or any other Artifact. `saveslot artifact shares` lists what is shared, and `saveslot artifact unshare` ends it at once.
  
  - A share is paused when what it covers changes: a query, a parameter, a bound column, or the definition of a table it reads. `share-confirm` shows the change, with the SQL before and after, and resumes it.
  - One asked for in the web viewer or in the deployer's front end waits until you confirm it on the confirmation page or with `saveslot approve`.
  - What the other account views is in your read records, marked with the share. It does not count as read by you.
  - The preview and the receipt of a deletion say with how many accounts an Artifact that reads the slot is shared.
  
  The operations are `artifact.share_invite`, `artifact.shares`, `artifact.share_confirm`, `artifact.unshare`, `shared.list` and `shared.evaluate`, for user sessions and web sessions only: a connection cannot share. In local mode they answer `not_in_this_version`.

### Patch Changes

- Updated dependencies [c69036f]
- Updated dependencies [8d6fa48]
- Updated dependencies [63901b8]
- Updated dependencies [f54a3f8]
- Updated dependencies [4d9ff4a]
- Updated dependencies [47398bd]
- Updated dependencies [3073c91]
- Updated dependencies [70a5997]
- Updated dependencies [f3f59ef]
- Updated dependencies [3a0f5ae]
- Updated dependencies [c3b94f3]
- Updated dependencies [7038233]
- Updated dependencies [0e028f4]
- Updated dependencies [b12c717]
- Updated dependencies [5c7b1d3]
- Updated dependencies [4dab32a]
- Updated dependencies [2492a01]
- Updated dependencies [fb3f694]
- Updated dependencies [487afce]
- Updated dependencies [35b88ce]
- Updated dependencies [3f29ca1]
- Updated dependencies [c3b8823]
  - @fluxvita/saveslot-contract@0.7.0-rc.0

## 0.6.2

### Patch Changes

- 14f3d80: **The product is written SaveSlot where people read it.** The command line's output and help, its errors, the MCP texts (the instructions, tool descriptions, receipts and refusals, the prompts, the rules a host's agent is given), the authorization and sign-in pages, and the web viewer's title now write SaveSlot. What is typed or matched stays lowercase: the command `saveslot`, the packages, `~/.saveslot` and its files, `SAVESLOT_*`, the scopes `saveslot.*`, the host entry named `saveslot` and the `## saveslot` section, and the `saveslot …:` tags of log lines.
- 6d85a98: `saveslot import` of a larger file no longer prints a `MaxListenersExceededWarning` in the middle of its receipt. The import itself was whole.
- Updated dependencies [0143fdd]
- Updated dependencies [c36def6]
- Updated dependencies [38ffdd4]
- Updated dependencies [cf3c191]
- Updated dependencies [acd8637]
- Updated dependencies [14f3d80]
- Updated dependencies [05a8a00]
- Updated dependencies [a360904]
- Updated dependencies [b5d8bb4]
- Updated dependencies [9d02edb]
- Updated dependencies [96cc9e8]
- Updated dependencies [8b12372]
- Updated dependencies [f4d3e52]
  - @fluxvita/saveslot-contract@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [7050288]
- Updated dependencies [ed52aa9]
- Updated dependencies [8386bf3]
- Updated dependencies [dccbcf8]
- Updated dependencies [e9f8394]
- Updated dependencies [aa664cd]
- Updated dependencies [10cc08d]
- Updated dependencies [20754c5]
- Updated dependencies [01e91ba]
  - @fluxvita/saveslot-contract@0.6.1

## 0.6.0

### Minor Changes

- 7ab7f05: `saveslot activity list` and `saveslot activity tables <slot>` read `activity` from the command line: the operations after a position (who, when, which tables), and which of a slot's tables changed after one. `activity list --follow` reads on as operations come, with long polls; with `--json` it writes one NDJSON line per entry, carrying the position to read on from after a break. A position a restore or an import invalidated ends it with exit code 3, and an error that can be retried is waited out. `saveslot connection list` shows when a connection last called `activity`. The client has `activity` and `activityTables`.
- 743f942: **The read audit gives each connection's latest reads in one call.** `reads.list` takes `per_connection` (1 to 50): of the reads the other filters keep, each connection's latest n, and the user session's own latest n as one more reader, all newest first. Until now this took one call per connection, so that one busy agent did not push the others out of a page. It is not paged: with `limit` or `cursor` it is `invalid_argument` (`mutually_exclusive`), outside 1 to 50 `invalid_argument` (`malformed`); the result has no `next_cursor`, and `total` is the number of reads given. Over HTTP it is `GET /v1/reads?per_connection=n`; on the command line, `saveslot reads --per-connection n`.
- 6a3285d: The outer layer of carrying out a whole slot's deletion: `saveslot slot delete <slot>` shows the slot's deletion preview and asks for the slot's name to confirm it, `--now` with no grace period (`immediate`), `--preview` for the preview and its handle only; `saveslot deletion apply <dc_…>` asks for the slot's name for a whole slot's handle and takes `--now`; the receipt says whether it was deleted and executed, or confirmed with its execution left to due execution. `GET /v1/deletions/overdue` (`deletions.overdue`, the user session's, read without a read record) gives the deletions overdue for physical erasure, either kind, and `saveslot status` and `saveslot doctor` show them with the home's user session, each its kind, its ID, its due time and how long past it, with no slot name; `/health`, which any caller may read, says nothing of them. The client has `deletions.overdue()`. `saveslot deletion apply <dc_…> --now` with a privacy deletion's handle is refused before asking.
- 1390a00: The outer layer of cancelling, reading and listing a whole slot's deletion: `POST /v1/deletions/{id}/cancellation` (`slots.cancel_deletion`) and `GET /v1/deletions?kind=slot` (`slots.list_deletions`), user sessions only; `GET /v1/deletions/{id}` dispatched by the kind of the ID, a whole slot's for user sessions only (any other caller gets the answer of an ID that is no deletion); the client's `slots.cancelDeletion` and `slots.listDeletions`; and `saveslot deletion cancel`, `deletion status` and the new `deletion list` (a user session's), which dispatch by the kind the service gives the ID and name the slot and its ID when asking. `not_found` gains the reason `deletion`, with `use: "resolve_cancel"` when given a privacy deletion's ID. With the user session, `saveslot deletion cancel` now reads the deletion before asking, a privacy deletion's too; with a connection's token it reads nothing first, as before.

### Patch Changes

- Updated dependencies [2b37113]
- Updated dependencies [36bb91e]
- Updated dependencies [0824d6e]
- Updated dependencies [dc991f3]
- Updated dependencies [765d384]
- Updated dependencies [6a451c6]
- Updated dependencies [4a2fe2f]
- Updated dependencies [ba96502]
- Updated dependencies [36156ed]
- Updated dependencies [3473ff6]
- Updated dependencies [4a6bd37]
- Updated dependencies [3d896d8]
- Updated dependencies [485a7ba]
- Updated dependencies [3fcf2c6]
- Updated dependencies [8027344]
- Updated dependencies [1398447]
- Updated dependencies [49a981c]
- Updated dependencies [64923e3]
- Updated dependencies [7af4cf7]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [9c83dae]
- Updated dependencies [2dc58f9]
- Updated dependencies [6a3285d]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [d528f56]
- Updated dependencies [c74ea3d]
- Updated dependencies [15d3c43]
  - @fluxvita/saveslot-contract@0.6.0

## 0.6.0-rc.0

### Minor Changes

- 7ab7f05: `saveslot activity list` and `saveslot activity tables <slot>` read `activity` from the command line: the operations after a position (who, when, which tables), and which of a slot's tables changed after one. `activity list --follow` reads on as operations come, with long polls; with `--json` it writes one NDJSON line per entry, carrying the position to read on from after a break. A position a restore or an import invalidated ends it with exit code 3, and an error that can be retried is waited out. `saveslot connection list` shows when a connection last called `activity`. The client has `activity` and `activityTables`.
- 743f942: **The read audit gives each connection's latest reads in one call.** `reads.list` takes `per_connection` (1 to 50): of the reads the other filters keep, each connection's latest n, and the user session's own latest n as one more reader, all newest first. Until now this took one call per connection, so that one busy agent did not push the others out of a page. It is not paged: with `limit` or `cursor` it is `invalid_argument` (`mutually_exclusive`), outside 1 to 50 `invalid_argument` (`malformed`); the result has no `next_cursor`, and `total` is the number of reads given. Over HTTP it is `GET /v1/reads?per_connection=n`; on the command line, `saveslot reads --per-connection n`.
- 6a3285d: The outer layer of carrying out a whole slot's deletion: `saveslot slot delete <slot>` shows the slot's deletion preview and asks for the slot's name to confirm it, `--now` with no grace period (`immediate`), `--preview` for the preview and its handle only; `saveslot deletion apply <dc_…>` asks for the slot's name for a whole slot's handle and takes `--now`; the receipt says whether it was deleted and executed, or confirmed with its execution left to due execution. `GET /v1/deletions/overdue` (`deletions.overdue`, the user session's, read without a read record) gives the deletions overdue for physical erasure, either kind, and `saveslot status` and `saveslot doctor` show them with the home's user session, each its kind, its ID, its due time and how long past it, with no slot name; `/health`, which any caller may read, says nothing of them. The client has `deletions.overdue()`. `saveslot deletion apply <dc_…> --now` with a privacy deletion's handle is refused before asking.
- 1390a00: The outer layer of cancelling, reading and listing a whole slot's deletion: `POST /v1/deletions/{id}/cancellation` (`slots.cancel_deletion`) and `GET /v1/deletions?kind=slot` (`slots.list_deletions`), user sessions only; `GET /v1/deletions/{id}` dispatched by the kind of the ID, a whole slot's for user sessions only (any other caller gets the answer of an ID that is no deletion); the client's `slots.cancelDeletion` and `slots.listDeletions`; and `saveslot deletion cancel`, `deletion status` and the new `deletion list` (a user session's), which dispatch by the kind the service gives the ID and name the slot and its ID when asking. `not_found` gains the reason `deletion`, with `use: "resolve_cancel"` when given a privacy deletion's ID. With the user session, `saveslot deletion cancel` now reads the deletion before asking, a privacy deletion's too; with a connection's token it reads nothing first, as before.

### Patch Changes

- Updated dependencies [2b37113]
- Updated dependencies [36bb91e]
- Updated dependencies [0824d6e]
- Updated dependencies [dc991f3]
- Updated dependencies [765d384]
- Updated dependencies [6a451c6]
- Updated dependencies [4a2fe2f]
- Updated dependencies [ba96502]
- Updated dependencies [36156ed]
- Updated dependencies [3473ff6]
- Updated dependencies [4a6bd37]
- Updated dependencies [3d896d8]
- Updated dependencies [485a7ba]
- Updated dependencies [3fcf2c6]
- Updated dependencies [8027344]
- Updated dependencies [1398447]
- Updated dependencies [49a981c]
- Updated dependencies [64923e3]
- Updated dependencies [7af4cf7]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [9c83dae]
- Updated dependencies [2dc58f9]
- Updated dependencies [6a3285d]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [d528f56]
- Updated dependencies [c74ea3d]
- Updated dependencies [15d3c43]
  - @fluxvita/saveslot-contract@0.6.0-rc.0

## 0.5.4

### Patch Changes

- @fluxvita/saveslot-contract@0.5.4

## 0.5.3

### Patch Changes

- @fluxvita/saveslot-contract@0.5.3

## 0.5.2

### Patch Changes

- Updated dependencies [3ddc7a4]
- Updated dependencies [b02761c]
- Updated dependencies [94c7c75]
- Updated dependencies [bbe6076]
- Updated dependencies [a0ab89f]
  - @fluxvita/saveslot-contract@0.5.2

## 0.5.1

### Patch Changes

- Updated dependencies [8c290d6]
- Updated dependencies [6084440]
  - @fluxvita/saveslot-contract@0.5.1

## 0.5.0

### Minor Changes

- 4e24988: The client has the Artifact operations (`artifacts.catalog`, `list`, `get`, `evaluate`, `health`, `create`, `update`, `restore`, `delete`), an Artifact's parameters going in `get`'s query string as `p.<name>`. The command line reads Artifacts: `saveslot artifact blocks [<block type>]`, `artifact list [--slot s]`, `artifact get <ar_…> [--rev n] [--eval [--param name=value]…]` (its revisions with their tokens, its Spec source, and with `--eval` each query's rows written as `saveslot record sql` writes them) and `artifact health <ar_…>`. What a caller stored (a title, a revision's note, the Spec source, a link, a problem's path, a query's values) is written inside the untrusted boundary, escaped; a revision token, an ID, a health state, a block type and a code stand outside only when they have their shape.
- 4e24988: The command line changes Artifacts: `saveslot artifact create <slot> <file>`, `artifact update --id <ar_…> --base-rev <token> <file> | --patch <file>`, `artifact restore --id <ar_…> --base-rev <token> --to <revision>` and `artifact delete --id <ar_…> --base-rev <token> [--yes]`. A Spec's file goes as it is written, so the service stores the file's text (the client takes it as a `JsonText`); the output of `artifact get --json` is taken too. `--base-rev` is required and sent as given, never filled in from the Artifact as it is now. Deleting shows the Artifact, its revisions and that the slot's data is not touched, and asks y/N, as `slot remove` does. `slot remove` lists the Artifacts that reference the slot before it asks, and a deletion's preview and receipt list them with what happens to them.
- 55624f4: The CLI's commands are named "group action" and correspond one to one with the MCP tools: `saveslot record read` and `record sql` (were `query` and `sql`), `history show` (was `history <table> <row>`) and `history as-of <table> [<row or entity>] <point>` (was `history <table> <row> --as-of`), `source find [<words>]` and `source get` (were `sources …`), `slot describe` (was `slot show`), `slot templates` (was `schema templates`), `slot definition [-o <file>]`, `slot change <file>`, `deletion preview`, `deletion apply` and `deletion cancel` (were `delete …`), `channel list` and `channel tables`, and `connection list`, `revoke`, `rename` and `slots` (were `connections …`).
  
  **The old spellings still work in 0.5.x**: each runs as its new command and says the new spelling on standard error. The next minor version removes them, so scripts that use them break then: `query`, `sql`, `sources`, `history <table> <row>`, `slot show`, `schema templates`, `schema get`, `schema draft` (as `slot change` when the document carries a slot ID, `slot create` otherwise), `connections …` and `delete …`.
  
  - `saveslot record write`, `record undo` and `record upsert` take the MCP tool's JSON arguments (`--args '<json>'`, or `--args -` from standard input), turned into the contract's `write` by the same code as the tool's, and send it over HTTP; the receipt is written in the CLI's words with its next steps as commands, and `--json` gives the contract's receipt. They run only with a connection instance's token in `SAVESLOT_TOKEN`; without it they exit 6 and say to run `saveslot connect shell`.
  - `saveslot connect shell --name <name> [--scope …] [--slots …]` issues a connection instance for an Agent that has a shell, prints its token once, and says to set it as that Agent's `SAVESLOT_TOKEN` in the environment the host gives the Agent, not in the user's own login shell.
  - The commands only the user session runs (`connect`, `connect shell`, `connection …`, `slot remove`, `policy set`, `reads`, `verify`, `export`, `import`) refuse while `SAVESLOT_TOKEN` is set (exit 6) and say to unset it.
  - `saveslot <group> --help` (and `saveslot <group> <action> --help`) gives, after the group's usage lines, what each of its commands that is an MCP tool's does, in the fixed lines of that tool's description (`Use for:`, `Not for:`, `Effect:`, `Precondition:`, `Returns:`), the tools named as commands.
  - `saveslot help agent` prints the glossary, the routing table and the numbered rules, from the same source as the server's `instructions`, with the commands written in the CLI's form.
  - `--yes` is taken by `setup`, `connect`, `slot remove`, `connection slots`, `connection revoke`, `policy set`, `pending resolve`, `deletion apply`, `deletion cancel`, `export` and `import` only; any other command given it is a usage error.
  
  The client has `write`, `channels` and `channelTables`. The contract package has the write tools' argument conversion and refusals (`writeToolCall`), which the server's MCP tools use too.
- 4e24988: `saveslot open [<path>] [--print]` opens the web viewer in the browser: the address comes from the service (`POST /v1/web/open`, which the client now has as `web.open`), in local mode with a one-time code. The browser is opened with the system's opener, the address one argument of it and no shell in between (`rundll32 url.dll,FileProtocolHandler` on Windows); the address, which carries the code, is then not written. `--print` only writes it, for a machine others use. The command is the user session's only: with `SAVESLOT_TOKEN` set it is refused (exit code 6). The path is percent-encoded where a URL path cannot hold a character as it is, and must start with `/` and not `//`; an address from the service that is not `http` or `https` is not opened. With the viewer turned off, exit code 4.
- 3bfeb99: The client paces itself under load. A request answered 429 `rate_limited`, or 503 `unavailable` with `Retry-After`, is sent again once its `Retry-After` has passed, up to three times by default (the `retries` option; 0 sends each request once); a 429 without `Retry-After` after a short backoff. A `Retry-After` longer than 30 seconds is not waited out, and the answer is thrown at once. A request refused with `unknown_table` or `unknown_field` is not sent again unchanged by the same client, which throws the same refusal at once, for a minute at most and until it changes a schema itself (`schemaDraft`, `resolve`). `ContractCallError` carries the answer's `Retry-After` as `retryAfterMs`.
- aec92ff: `GET /v1/deletions/{id}` answers a `deletion` item only: the ID of an item of another type is `not_found`, and that item is not recorded as read, so its version does not answer a later `item_ver` fallback. The client gains `deletion({ id })`, and `saveslot deletion status` asks by it.
  
  Over MCP, `pending_show` on a `deletion` item says that its detail is read with `saveslot deletion status <id>` or `GET /v1/deletions/{id}`, rather than rendering it as another item; the detail and the receipt's states over MCP come in a later version.
- 44ac473: **Agents find saveslot's official skills over MCP.** An agent in a host with no skill installed can now find the official skills, the guides for keeping one kind of record, with the MCP tool `skill_read`. Without an `id` it lists them, each with when to use it, and ends with a line saying to draft a slot as usual when none fits. With an `id` it reads that skill's guide, or a file the guide names (`file`). The tool is listed to a connection with `saveslot.schema`, where `slot_create` is, and `slot_create`'s description points to it. The skills are the ones this version depends on (`@fluxvita/saveslot-skills`, `^0.2.0`), so they name this version's tools; their text is saveslot's own and is given outside the untrusted boundary when it matches what was released.
  
  The read operation `skills` gives the same over HTTP (`GET /v1/skills`, `GET /v1/skills/{id}` with `file`) to any credential with `saveslot.read`. It reads no data of the tenant and records nothing in the read_log; an unknown skill or file is `not_found` (`skill`, `skill_file`). The command line reads them with `saveslot skill read [<id>] [--file <path>]`. A server-mode deployment can hide skills by id with `SAVESLOT_HIDDEN_SKILLS`.
  
  To make room in the default tool list (still at most 6,570 tokens), repeated parameter texts are shorter: `task` ("Task label for all its calls; never user words or data."), `cursor`, the history tools' `row`, and the result-limit line of the tools that page by cursor ("Pages past 36,000 bytes: …"); `limit` no longer states its default (the contract's still applies, and over MCP the result budget may show fewer).

### Patch Changes

- 4e24988: `artifact.get` gives `total`, the revisions the Artifact keeps, and `artifact.list` gives `total`, the Artifacts the caller lists, as every page's result does. The client refuses a `JsonText` with a lone surrogate, or for anything but `spec`; the command line refuses a Spec or patch file that is not well-formed UTF-8.
- Updated dependencies [6613e59]
- Updated dependencies [55624f4]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [a0e6b57]
- Updated dependencies [6df19c0]
- Updated dependencies [8d71a1b]
- Updated dependencies [55624f4]
- Updated dependencies [524df28]
- Updated dependencies [ccb0421]
- Updated dependencies [ccb0421]
- Updated dependencies [aec92ff]
- Updated dependencies [0fe0a7f]
- Updated dependencies [4e24988]
- Updated dependencies [240f579]
- Updated dependencies [eb50964]
- Updated dependencies [4e24988]
- Updated dependencies [bb70025]
- Updated dependencies [1854f9b]
- Updated dependencies [9116fe3]
- Updated dependencies [010baa2]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [44ac473]
- Updated dependencies [61d2923]
- Updated dependencies [b2f61c0]
- Updated dependencies [4e24988]
- Updated dependencies [273b659]
  - @fluxvita/saveslot-contract@0.5.0

## 0.5.0-rc.2

### Patch Changes

- @fluxvita/saveslot-contract@0.5.0-rc.2

## 0.5.0-rc.1

### Patch Changes

- Updated dependencies [b2f61c0]
  - @fluxvita/saveslot-contract@0.5.0-rc.1

## 0.5.0-rc.0

### Minor Changes

- 4e24988: The client has the Artifact operations (`artifacts.catalog`, `list`, `get`, `evaluate`, `health`, `create`, `update`, `restore`, `delete`), an Artifact's parameters going in `get`'s query string as `p.<name>`. The command line reads Artifacts: `saveslot artifact blocks [<block type>]`, `artifact list [--slot s]`, `artifact get <ar_…> [--rev n] [--eval [--param name=value]…]` (its revisions with their tokens, its Spec source, and with `--eval` each query's rows written as `saveslot record sql` writes them) and `artifact health <ar_…>`. What a caller stored (a title, a revision's note, the Spec source, a link, a problem's path, a query's values) is written inside the untrusted boundary, escaped; a revision token, an ID, a health state, a block type and a code stand outside only when they have their shape.
- 4e24988: The command line changes Artifacts: `saveslot artifact create <slot> <file>`, `artifact update --id <ar_…> --base-rev <token> <file> | --patch <file>`, `artifact restore --id <ar_…> --base-rev <token> --to <revision>` and `artifact delete --id <ar_…> --base-rev <token> [--yes]`. A Spec's file goes as it is written, so the service stores the file's text (the client takes it as a `JsonText`); the output of `artifact get --json` is taken too. `--base-rev` is required and sent as given, never filled in from the Artifact as it is now. Deleting shows the Artifact, its revisions and that the slot's data is not touched, and asks y/N, as `slot remove` does. `slot remove` lists the Artifacts that reference the slot before it asks, and a deletion's preview and receipt list them with what happens to them.
- 55624f4: The CLI's commands are named "group action" and correspond one to one with the MCP tools: `saveslot record read` and `record sql` (were `query` and `sql`), `history show` (was `history <table> <row>`) and `history as-of <table> [<row or entity>] <point>` (was `history <table> <row> --as-of`), `source find [<words>]` and `source get` (were `sources …`), `slot describe` (was `slot show`), `slot templates` (was `schema templates`), `slot definition [-o <file>]`, `slot change <file>`, `deletion preview`, `deletion apply` and `deletion cancel` (were `delete …`), `channel list` and `channel tables`, and `connection list`, `revoke`, `rename` and `slots` (were `connections …`).
  
  **The old spellings still work in 0.5.x**: each runs as its new command and says the new spelling on standard error. The next minor version removes them, so scripts that use them break then: `query`, `sql`, `sources`, `history <table> <row>`, `slot show`, `schema templates`, `schema get`, `schema draft` (as `slot change` when the document carries a slot ID, `slot create` otherwise), `connections …` and `delete …`.
  
  - `saveslot record write`, `record undo` and `record upsert` take the MCP tool's JSON arguments (`--args '<json>'`, or `--args -` from standard input), turned into the contract's `write` by the same code as the tool's, and send it over HTTP; the receipt is written in the CLI's words with its next steps as commands, and `--json` gives the contract's receipt. They run only with a connection instance's token in `SAVESLOT_TOKEN`; without it they exit 6 and say to run `saveslot connect shell`.
  - `saveslot connect shell --name <name> [--scope …] [--slots …]` issues a connection instance for an Agent that has a shell, prints its token once, and says to set it as that Agent's `SAVESLOT_TOKEN` in the environment the host gives the Agent, not in the user's own login shell.
  - The commands only the user session runs (`connect`, `connect shell`, `connection …`, `slot remove`, `policy set`, `reads`, `verify`, `export`, `import`) refuse while `SAVESLOT_TOKEN` is set (exit 6) and say to unset it.
  - `saveslot <group> --help` (and `saveslot <group> <action> --help`) gives, after the group's usage lines, what each of its commands that is an MCP tool's does, in the fixed lines of that tool's description (`Use for:`, `Not for:`, `Effect:`, `Precondition:`, `Returns:`), the tools named as commands.
  - `saveslot help agent` prints the glossary, the routing table and the numbered rules, from the same source as the server's `instructions`, with the commands written in the CLI's form.
  - `--yes` is taken by `setup`, `connect`, `slot remove`, `connection slots`, `connection revoke`, `policy set`, `pending resolve`, `deletion apply`, `deletion cancel`, `export` and `import` only; any other command given it is a usage error.
  
  The client has `write`, `channels` and `channelTables`. The contract package has the write tools' argument conversion and refusals (`writeToolCall`), which the server's MCP tools use too.
- 4e24988: `saveslot open [<path>] [--print]` opens the web viewer in the browser: the address comes from the service (`POST /v1/web/open`, which the client now has as `web.open`), in local mode with a one-time code. The browser is opened with the system's opener, the address one argument of it and no shell in between (`rundll32 url.dll,FileProtocolHandler` on Windows); the address, which carries the code, is then not written. `--print` only writes it, for a machine others use. The command is the user session's only: with `SAVESLOT_TOKEN` set it is refused (exit code 6). The path is percent-encoded where a URL path cannot hold a character as it is, and must start with `/` and not `//`; an address from the service that is not `http` or `https` is not opened. With the viewer turned off, exit code 4.
- 3bfeb99: The client paces itself under load. A request answered 429 `rate_limited`, or 503 `unavailable` with `Retry-After`, is sent again once its `Retry-After` has passed, up to three times by default (the `retries` option; 0 sends each request once); a 429 without `Retry-After` after a short backoff. A `Retry-After` longer than 30 seconds is not waited out, and the answer is thrown at once. A request refused with `unknown_table` or `unknown_field` is not sent again unchanged by the same client, which throws the same refusal at once, for a minute at most and until it changes a schema itself (`schemaDraft`, `resolve`). `ContractCallError` carries the answer's `Retry-After` as `retryAfterMs`.
- aec92ff: `GET /v1/deletions/{id}` answers a `deletion` item only: the ID of an item of another type is `not_found`, and that item is not recorded as read, so its version does not answer a later `item_ver` fallback. The client gains `deletion({ id })`, and `saveslot deletion status` asks by it.
  
  Over MCP, `pending_show` on a `deletion` item says that its detail is read with `saveslot deletion status <id>` or `GET /v1/deletions/{id}`, rather than rendering it as another item; the detail and the receipt's states over MCP come in a later version.
- eb50964: A new read operation, `lookup` (MCP `record_lookup`, `POST /v1/lookup`, `saveslot record lookup <about>`): a few of the user's words in `about` and a period in `period` (`this month`, `last 14 days`, `2026-11`, …) give, in one call, the table they name, the count and the sum, average, minimum and maximum of its numeric fields, optionally grouped by day, week, month or year, and the latest rows. Words are folded as `keymatch@1` folds them (NFKC and simple case folding; the new `foldCase` in `schema-core`) and matched only against table names, aliases, field names and `enum` values (a field or slot name alone never answers), with no model: the same data and parameters give the same result. Tables tied on score come back as `ambiguous`, nothing matched as `no_match` with the closest tables or the slots in range; neither is an error. A matched value gives a condition only when its word matched values of one field and not the table's name or an alias, at most one condition per word. The result says which table, fields and conditions were used and gives the SQL it ran; handed to `sql`, each statement gives the same rows. Each statement runs and is recorded as `sql` runs and records it. A linked table is read as `sql` reads one: `period` becomes its `FOR VALID_TIME FROM … TO …`, without one its default window, said in `linked`. Two new warnings: `period_not_applied` and `group_by_unavailable`.
  
  The server's `instructions` now point a number, a total or the latest few at `record_lookup`, which takes "(start here)" from `slot_list`'s title; `record_read`'s title is now "Read this user's records row by row".
- 44ac473: **Agents find saveslot's official skills over MCP.** An agent in a host with no skill installed can now find the official skills, the guides for keeping one kind of record, with the MCP tool `skill_read`. Without an `id` it lists them, each with when to use it, and ends with a line saying to draft a slot as usual when none fits. With an `id` it reads that skill's guide, or a file the guide names (`file`). The tool is listed to a connection with `saveslot.schema`, where `slot_create` is, and `slot_create`'s description points to it. The skills are the ones this version depends on (`@fluxvita/saveslot-skills`, `^0.2.0`), so they name this version's tools; their text is saveslot's own and is given outside the untrusted boundary when it matches what was released.
  
  The read operation `skills` gives the same over HTTP (`GET /v1/skills`, `GET /v1/skills/{id}` with `file`) to any credential with `saveslot.read`. It reads no data of the tenant and records nothing in the read_log; an unknown skill or file is `not_found` (`skill`, `skill_file`). The command line reads them with `saveslot skill read [<id>] [--file <path>]`. A server-mode deployment can hide skills by id with `SAVESLOT_HIDDEN_SKILLS`.
  
  To make room in the default tool list (still at most 6,570 tokens), repeated parameter texts are shorter: `task` ("Task label for all its calls; never user words or data."), `cursor`, the history tools' `row`, and the result-limit line of the tools that page by cursor ("Pages past 36,000 bytes: …"); `limit` no longer states its default (the contract's still applies, and over MCP the result budget may show fewer).

### Patch Changes

- 4e24988: `artifact.get` gives `total`, the revisions the Artifact keeps, and `artifact.list` gives `total`, the Artifacts the caller lists, as every page's result does. The client refuses a `JsonText` with a lone surrogate, or for anything but `spec`; the command line refuses a Spec or patch file that is not well-formed UTF-8.
- Updated dependencies [6613e59]
- Updated dependencies [55624f4]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [a0e6b57]
- Updated dependencies [6df19c0]
- Updated dependencies [8d71a1b]
- Updated dependencies [55624f4]
- Updated dependencies [524df28]
- Updated dependencies [ccb0421]
- Updated dependencies [ccb0421]
- Updated dependencies [aec92ff]
- Updated dependencies [0fe0a7f]
- Updated dependencies [4e24988]
- Updated dependencies [240f579]
- Updated dependencies [eb50964]
- Updated dependencies [4e24988]
- Updated dependencies [bb70025]
- Updated dependencies [1854f9b]
- Updated dependencies [9116fe3]
- Updated dependencies [010baa2]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [44ac473]
- Updated dependencies [61d2923]
- Updated dependencies [4e24988]
- Updated dependencies [273b659]
  - @fluxvita/saveslot-contract@0.5.0-rc.0

## 0.4.3

### Patch Changes

- @fluxvita/saveslot-contract@0.4.3

## 0.4.2

### Patch Changes

- @fluxvita/saveslot-contract@0.4.2

## 0.4.1

### Patch Changes

- @fluxvita/saveslot-contract@0.4.1

## 0.4.0

### Minor Changes

- c684fcc: `saveslot delete --source <s_…>…` deletes source data with the CLI. It shows the preview (the totals first, each row's result and what it rests on, the writes that will take effect, "(none)" when none, those that will become awaiting confirmation, the items superseded, what is not deleted), asks the person to type `delete` (a `y` is not taken), and confirms with the handle of the preview just shown. The receipt gives the deletion's ID, when its grace period ends, each row's new `ver` and the metadata kept. When what the deletion would do changes before the answer, the new preview is shown and asked again; an expired confirmation is previewed again. A source that is not there, not visible, deleted already or pending deletion is named with its state, and a pending one with its deletion.
  
  `saveslot delete preview --source …` gives the preview and its `dc_` handle (valid 10 minutes), `--json` for scripts. `saveslot delete apply <dc_…>` shows that preview again and asks, or with `--yes` deletes without showing or asking. `--limit` and `--cursor` are passed to the preview, which does not page its rows in this version.
  
  Exit codes: a handle outdated since its preview, expired or confirmed already exits 3 (an outdated one writes the new handle); without a terminal and without `--yes`, a declined question, and `--source` with `--yes`, nothing is done (exit 8). `saveslot delete status` is not in this version.
  
  The client has `deletionPreview` and `delete`, and the contract package the types of `deletion_preview` and `delete`.
- bbb04a6: A connection's slot range can be changed after it is issued, without a new authorization or token, for connections made through OAuth and for static tokens alike. A user session calls `connections.update` with `slots` (slot names or IDs, or `"all"`) instead of `name`, one of the two per call; over HTTP, `PATCH /v1/connections/{id}` with `{"slots": [...]}` or `{"slots": "all"}`; on the command line, `saveslot connections slots <name or ID>` with a comma list that replaces the range, `--add` and `--remove`, or `--all`, showing the slots added and taken away before it asks. The scopes do not change. The new range applies from the connection's next request: slots taken away are then out of its range everywhere, and a list moved to "all" may create slots again. The same range as now records nothing; a revoked or disabled connection is refused (`invalid_argument`, `connection_inactive`), and a connection cannot change its own range.
  
  The change is recorded as a new event type, `principal.scope_changed` (`v` = 1), carrying the connection's whole new state. Its actor is the user principal, or `system` with trigger `restore`, the writing a restore uses to put back the range a connection last had; only that writing may leave the range empty. A log that has one cannot be replayed, verified or imported by an earlier version: the earlier kernel stops on the unknown event type and, since a type it does not know cannot be told from damage, reports it as an invalid event (an import is refused as unrecognized, `verify --replay` finds an invalid event), not as a file from a newer saveslot. Use this version or later to open or import such a log.
  
  A page cursor is bound to the caller's range as stored: a later page after the range changed is refused with `handle_expired` (`scope_changed`); a cursor issued before this version carries no range and is refused with `handle_expired` (`format_changed`), whether or not the range changed. A write sent again under the same request key after its slot left the caller's range is refused as `unknown_table` instead of being replayed or written into another slot with a table of that name; a `resolve` sent again on an item now out of range is `not_found`; a `dc_` whose slot is now out of range is answered as one the service never gave, also when it was confirmed already.

### Patch Changes

- cddfe1d: The event format reads a whole slot's deletion. `deletion.confirmed` and `deletion.executed` have a second form, at `v` = 2: `target.kind` `slot` (a new value of the deletion kinds) with `target.upto`, no sources and no positions, and the metadata blocks `max_ids` and `deletions` on the confirmation, `confirmed`, `max_ids` and `deletions/<k>` (with the new state values `executed` and `cancelled`) on the tombstone. `deletionEventVersion` and `wholeSlotTarget` tell the form. A per-source deletion's events keep `v` = 1 and their bytes.
  
  Applied, the confirmation freezes the slot (`slots.frozen_by`): from then on it is no slot to reads, writes, the catalog and connection ranges, its name stays taken, and its data blocks read as pending (metadata blocks through `readMetaBlocks`). The cancellation unfreezes it. The tombstone clears the slot's data blocks (`clearSlotBlocks`), drops every version's physical tables, takes everything of the slot out of the materialized state, and leaves the deletions' rows (`deletions.slot_id`, `closed_by`), the slot ID as used and the numbers it used as a floor for new table and rule numbers (`deleted_slot_ids`). A replay given the wholly deleted slots (`wholeSlotTombstones`, `ApplyOptions.deletedSlots`) checks their events on the chain and applies only their tombstones; `log.reconcile` does so, and `log.verify` accepts the blocks such a tombstone cleared. No operation writes these events yet.
  
  A whole slot's deletion gives no `deletion` item, so `DeletionDetail.kind` stays the kinds a per-source deletion has (`slot` excluded). A connection's range may keep naming a wholly deleted slot: changing the range, and replaying it, accept that ID. A cancellation or tombstone whose header names another slot than its deletion's stops apply. `log.reconcile` stops with an error, to be run again, when a slot is wholly deleted while it runs.
  
  An export lists the slots deleted whole in its manifest (`slot_deletions`, `ExportSlotDeletion`; the export format is then 2): each whole-slot deletion executed by the export's end, and each pending one whose slot the file writes as placeholders. An import reads every segment's manifest before it applies anything, applies none of a listed slot's events but its tombstone, accepts the blocks such a tombstone cleared and the placeholders of such a confirmation, and refuses as `incomplete` a manifest whose list does not match the file. A file with a whole-slot deletion pending as placeholders is refused at the import's event, as a placeholder of a deletion by source is: the import does not add tombstones in this version. The CLI and the client take an export of format 2. A version before this one refuses an export of format 2 as `unsupported_format` (`newer_version`), and stops at the first of these events at `v` = 2 in an export of format 1 (`unknown_version`, given as the same reason). In live apply, a whole slot's tombstone whose `upto`, confirmation `seq` or due time is not its confirmation's stops apply, and `log.verify` reports a data block of a wholly deleted slot, up to its `upto`, that is still held.
  
  Deleting a whole slot is not offered in this version: no operation writes these events, and this version only reads them. What it reads is not all carried out: a whole slot's deletion is not carried out at its due time (the due-time run leaves it out, `dueDeletions` does not list it, and `executeDeletion` refuses it as `internal`, `not_implemented`), so one that reached the store pending through an import stays pending, its slot frozen; a request repeated with the request key of the operation that created a slot gives back that operation's receipt while the slot is frozen; `reads.list` lists the frozen slot's read records during the grace period. The residue clean-up keeps the rows the tombstone deletes from the slot's metadata and local tables (the tombstone also adds rows to `deleted_slot_ids`, which hold slot IDs and numbering floors only); whether it covers what the slot's business and version tables leave after they are dropped or rewritten (in the write-ahead log, free pages and statistics) is not settled in this version.
- Updated dependencies [8e0eb8d]
- Updated dependencies [326df3a]
- Updated dependencies [c684fcc]
- Updated dependencies [bbb04a6]
- Updated dependencies [7cf1406]
- Updated dependencies [50a8ef7]
- Updated dependencies [470508d]
- Updated dependencies [11ad8f2]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [f29f0a8]
- Updated dependencies [80165e7]
- Updated dependencies [0dc84dd]
- Updated dependencies [b8c6865]
- Updated dependencies [77966d2]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [cddfe1d]
- Updated dependencies [63c534b]
  - @fluxvita/saveslot-contract@0.4.0

## 0.4.0-rc.1

### Patch Changes

- Updated dependencies [80165e7]
- Updated dependencies [63c534b]
  - @fluxvita/saveslot-contract@0.4.0-rc.1

## 0.4.0-rc.0

### Minor Changes

- c684fcc: `saveslot delete --source <s_…>…` deletes source data with the CLI. It shows the preview (the totals first, each row's result and what it rests on, the writes that will take effect, "(none)" when none, those that will become awaiting confirmation, the items superseded, what is not deleted), asks the person to type `delete` (a `y` is not taken), and confirms with the handle of the preview just shown. The receipt gives the deletion's ID, when its grace period ends, each row's new `ver` and the metadata kept. When what the deletion would do changes before the answer, the new preview is shown and asked again; an expired confirmation is previewed again. A source that is not there, not visible, deleted already or pending deletion is named with its state, and a pending one with its deletion.
  
  `saveslot delete preview --source …` gives the preview and its `dc_` handle (valid 10 minutes), `--json` for scripts. `saveslot delete apply <dc_…>` shows that preview again and asks, or with `--yes` deletes without showing or asking. `--limit` and `--cursor` are passed to the preview, which does not page its rows in this version.
  
  Exit codes: a handle outdated since its preview, expired or confirmed already exits 3 (an outdated one writes the new handle); without a terminal and without `--yes`, a declined question, and `--source` with `--yes`, nothing is done (exit 8). `saveslot delete status` is not in this version.
  
  The client has `deletionPreview` and `delete`, and the contract package the types of `deletion_preview` and `delete`.
- bbb04a6: A connection's slot range can be changed after it is issued, without a new authorization or token, for connections made through OAuth and for static tokens alike. A user session calls `connections.update` with `slots` (slot names or IDs, or `"all"`) instead of `name`, one of the two per call; over HTTP, `PATCH /v1/connections/{id}` with `{"slots": [...]}` or `{"slots": "all"}`; on the command line, `saveslot connections slots <name or ID>` with a comma list that replaces the range, `--add` and `--remove`, or `--all`, showing the slots added and taken away before it asks. The scopes do not change. The new range applies from the connection's next request: slots taken away are then out of its range everywhere, and a list moved to "all" may create slots again. The same range as now records nothing; a revoked or disabled connection is refused (`invalid_argument`, `connection_inactive`), and a connection cannot change its own range.
  
  The change is recorded as a new event type, `principal.scope_changed` (`v` = 1), carrying the connection's whole new state. Its actor is the user principal, or `system` with trigger `restore`, the writing a restore uses to put back the range a connection last had; only that writing may leave the range empty. A log that has one cannot be replayed, verified or imported by an earlier version: the earlier kernel stops on the unknown event type and, since a type it does not know cannot be told from damage, reports it as an invalid event (an import is refused as unrecognized, `verify --replay` finds an invalid event), not as a file from a newer saveslot. Use this version or later to open or import such a log.
  
  A page cursor is bound to the caller's range as stored: a later page after the range changed is refused with `handle_expired` (`scope_changed`); a cursor issued before this version carries no range and is refused with `handle_expired` (`format_changed`), whether or not the range changed. A write sent again under the same request key after its slot left the caller's range is refused as `unknown_table` instead of being replayed or written into another slot with a table of that name; a `resolve` sent again on an item now out of range is `not_found`; a `dc_` whose slot is now out of range is answered as one the service never gave, also when it was confirmed already.

### Patch Changes

- cddfe1d: The event format reads a whole slot's deletion. `deletion.confirmed` and `deletion.executed` have a second form, at `v` = 2: `target.kind` `slot` (a new value of the deletion kinds) with `target.upto`, no sources and no positions, and the metadata blocks `max_ids` and `deletions` on the confirmation, `confirmed`, `max_ids` and `deletions/<k>` (with the new state values `executed` and `cancelled`) on the tombstone. `deletionEventVersion` and `wholeSlotTarget` tell the form. A per-source deletion's events keep `v` = 1 and their bytes.
  
  Applied, the confirmation freezes the slot (`slots.frozen_by`): from then on it is no slot to reads, writes, the catalog and connection ranges, its name stays taken, and its data blocks read as pending (metadata blocks through `readMetaBlocks`). The cancellation unfreezes it. The tombstone clears the slot's data blocks (`clearSlotBlocks`), drops every version's physical tables, takes everything of the slot out of the materialized state, and leaves the deletions' rows (`deletions.slot_id`, `closed_by`), the slot ID as used and the numbers it used as a floor for new table and rule numbers (`deleted_slot_ids`). A replay given the wholly deleted slots (`wholeSlotTombstones`, `ApplyOptions.deletedSlots`) checks their events on the chain and applies only their tombstones; `log.reconcile` does so, and `log.verify` accepts the blocks such a tombstone cleared. No operation writes these events yet.
  
  A whole slot's deletion gives no `deletion` item, so `DeletionDetail.kind` stays the kinds a per-source deletion has (`slot` excluded). A connection's range may keep naming a wholly deleted slot: changing the range, and replaying it, accept that ID. A cancellation or tombstone whose header names another slot than its deletion's stops apply. `log.reconcile` stops with an error, to be run again, when a slot is wholly deleted while it runs.
  
  An export lists the slots deleted whole in its manifest (`slot_deletions`, `ExportSlotDeletion`; the export format is then 2): each whole-slot deletion executed by the export's end, and each pending one whose slot the file writes as placeholders. An import reads every segment's manifest before it applies anything, applies none of a listed slot's events but its tombstone, accepts the blocks such a tombstone cleared and the placeholders of such a confirmation, and refuses as `incomplete` a manifest whose list does not match the file. A file with a whole-slot deletion pending as placeholders is refused at the import's event, as a placeholder of a deletion by source is: the import does not add tombstones in this version. The CLI and the client take an export of format 2. A version before this one refuses an export of format 2 as `unsupported_format` (`newer_version`), and stops at the first of these events at `v` = 2 in an export of format 1 (`unknown_version`, given as the same reason). In live apply, a whole slot's tombstone whose `upto`, confirmation `seq` or due time is not its confirmation's stops apply, and `log.verify` reports a data block of a wholly deleted slot, up to its `upto`, that is still held.
  
  Left for the step that writes these events, to be done before it ships: a whole slot's deletion is not carried out at its due time (the due-time run leaves it out, `dueDeletions` does not list it, and `executeDeletion` refuses it as `internal`, `not_implemented`), so one that reached the store pending through an import stays pending, its slot frozen, until that step brings its expiry; a request repeated with the request key of the operation that created a slot gives back that operation's receipt while the slot is frozen; `reads.list` lists the frozen slot's read records during the grace period; the property test of the whole-slot deletion generates no reads, rules or derived tables in the slot. Whether the residue clean-up covers a whole slot's deletion is also to be settled then: the rows its tombstone deletes from the slot's metadata and local tables (kept by the clean-up in this version; the tombstone also adds rows to `deleted_slot_ids`, which hold slot IDs and numbering floors only), and what the slot's business and version tables leave after they are dropped or rewritten (in the write-ahead log, free pages and statistics).
- Updated dependencies [8e0eb8d]
- Updated dependencies [326df3a]
- Updated dependencies [c684fcc]
- Updated dependencies [bbb04a6]
- Updated dependencies [7cf1406]
- Updated dependencies [50a8ef7]
- Updated dependencies [470508d]
- Updated dependencies [11ad8f2]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [f29f0a8]
- Updated dependencies [0dc84dd]
- Updated dependencies [b8c6865]
- Updated dependencies [77966d2]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [cddfe1d]
  - @fluxvita/saveslot-contract@0.4.0-rc.0

## 0.3.0

### Minor Changes

- 5368c5b: When `SAVESLOT_TOKEN` is set and is not a connection instance token, the CLI now says the variable is the cause and which case it is (empty, the user session token, another form), with what to do, instead of one sentence naming four possible files. `CredentialError` has three new codes for these: `token_empty`, `token_session` and `token_malformed`; `malformed` is now only about the session file, `profiles.json` and a profile's credentials file. `saveslot mcp` tells the same cases apart on standard error: `no_token` (not set or empty), `session_token`, `malformed_token`. A profile that does not exist (`saveslot profile use`, `--profile`) now exits 4, not found, instead of 6.
- eeea3ad: `policy.set` is reachable: `PUT /v1/slots/{slot}/policy` with `{"auto_apply": [...]}` changes which schema changes a slot applies without a confirmation, for a user session only (a connection gets `insufficient_scope`); the slot by name only. The client has `slots.setPolicy`, and the command line `saveslot policy set <slot> --allow <class> --deny <class>`, which works out the whole set from the policy as it is, shows the change and asks first, and sends it by the slot's name. Given a name that no slot has but that is a slot's ID, the command line uses that slot; a name that looks like another slot's ID names its own slot. An `Idempotency-Key` is refused, as for `slots.remove`.

### Patch Changes

- Updated dependencies [aded1b6]
- Updated dependencies [3656884]
- Updated dependencies [b26c23a]
- Updated dependencies [cf42915]
- Updated dependencies [c4280d9]
- Updated dependencies [eeea3ad]
- Updated dependencies [1e6fe07]
  - @fluxvita/saveslot-contract@0.3.0

## 0.3.0-rc.1

### Patch Changes

- Updated dependencies [1e6fe07]
  - @fluxvita/saveslot-contract@0.3.0-rc.1

## 0.3.0-rc.0

### Minor Changes

- 5368c5b: When `SAVESLOT_TOKEN` is set and is not a connection instance token, the CLI now says the variable is the cause and which case it is (empty, the user session token, another form), with what to do, instead of one sentence naming four possible files. `CredentialError` has three new codes for these: `token_empty`, `token_session` and `token_malformed`; `malformed` is now only about the session file, `profiles.json` and a profile's credentials file. `saveslot mcp` tells the same cases apart on standard error: `no_token` (not set or empty), `session_token`, `malformed_token`. A profile that does not exist (`saveslot profile use`, `--profile`) now exits 4, not found, instead of 6.
- eeea3ad: `policy.set` is reachable: `PUT /v1/slots/{slot}/policy` with `{"auto_apply": [...]}` changes which schema changes a slot applies without a confirmation, for a user session only (a connection gets `insufficient_scope`); the slot by name only. The client has `slots.setPolicy`, and the command line `saveslot policy set <slot> --allow <class> --deny <class>`, which works out the whole set from the policy as it is, shows the change and asks first, and sends it by the slot's name. Given a name that no slot has but that is a slot's ID, the command line uses that slot; a name that looks like another slot's ID names its own slot. An `Idempotency-Key` is refused, as for `slots.remove`.

### Patch Changes

- Updated dependencies [3656884]
- Updated dependencies [b26c23a]
- Updated dependencies [cf42915]
- Updated dependencies [c4280d9]
- Updated dependencies [eeea3ad]
  - @fluxvita/saveslot-contract@0.3.0-rc.0

## 0.2.2

### Patch Changes

- @fluxvita/saveslot-contract@0.2.2

## 0.2.1

### Patch Changes

- @fluxvita/saveslot-contract@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [12c23c6]
- Updated dependencies [d5d9c8f]
- Updated dependencies [90ab30a]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
  - @fluxvita/saveslot-contract@0.2.0

## 0.2.0-rc.2

### Patch Changes

- @fluxvita/saveslot-contract@0.2.0-rc.2

## 0.2.0-rc.1

### Patch Changes

- @fluxvita/saveslot-contract@0.2.0-rc.1

## 0.2.0-rc.0

### Patch Changes

- Updated dependencies [12c23c6]
- Updated dependencies [d5d9c8f]
- Updated dependencies [90ab30a]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
  - @fluxvita/saveslot-contract@0.2.0-rc.0

## 0.1.0

### Patch Changes

- @fluxvita/saveslot-contract@0.1.0

## 0.1.0-rc.0

### Patch Changes

- @fluxvita/saveslot-contract@0.1.0-rc.0
