# 14 · Building an app on saveslot

English · [简体中文](../zh-CN/guide/14-building-an-app.md)

This chapter is for developers of an app that reads a person's saveslot and shows it to them: a dashboard, a console, a companion app on their phone. Such an app is a program that calls HTTP (chapter 11, section 2, "Programs without an agent: HTTP"), and it runs again and again while the person looks at it, so how it asks matters more than for a script that runs once. It gives five rules that keep an app cheap for the service, and a tool that counts an app's requests before it ships.

Why it matters: the requests of one account share one budget. In server mode the deployer can limit each account's requests per minute (chapter 13, section 2), and a tenant's requests in flight are bounded too; past either, a request is refused with `rate_limited`, and nothing of it is done. An app that pages through a raw table every few seconds spends that budget for every agent of the same person, and its own answers get slower as well.

Specification: [`../spec/04-contract.md`](../spec/04-contract.md) (the operations and their errors), [`../spec/04-contract-types.md`](../spec/04-contract-types.md) (paging, `fields`, the error codes and their fields), [`../spec/05-surfaces.md`](../spec/05-surfaces.md) section 14 (the HTTP routes, status codes and `Retry-After`), [`../spec/02-architecture.md`](../spec/02-architecture.md) §5 "Rate limiting and quotas".

## 1. Show summaries, not raw tables

A view that shows a total, a count or an average per day, week or category should read the summary, not read every row and add it up in the app.

- **A derived table** (chapter 9): its rule, a grouped aggregate in restricted SQL, is part of the slot's schema, and saveslot keeps it current as writes come in. One `query` of the derived table gives one row per group, however many rows the base table has. A summary the app shows every time it opens belongs here.
- **One `sql` query** (chapter 6): a single `SELECT` with `GROUP BY` that the service computes, for a summary that is not worth a derived table. It returns at most `max_rows` rows a page (default 100, at most 1,000).

The catalog describes the schema, which changes only when the schema does. Read it when the app starts, and again when a result's `sv` (the schema version) is not the one the app has, or after a refusal for an unknown name (section 4); not on every refresh. Ask for the tables' profiles (`include_profiles: true`, row counts and time ranges) only once at start or when the person opens a view that shows them: each profile is computed over the whole table on every call, so asking for it on every refresh is the load this chapter is about.

## 2. Refresh only when something changed

An app that reads again on a timer reads the same data again and again. Ask first whether anything changed, and read only then.

- **With a user session** (the person signed in to the app): `log.end` (`GET /v1/log/end`) answers the operation number (`seq`) and the time of the latest event in the account. Keep the `seq` the view was read at; while `log.end` answers the same, nothing changed and there is nothing to read.
- **With a connection** (a token issued with `saveslot connect http`): `log.end` takes a user session only. Ask once for a whole slot: `GET /v1/slots/{slot}/activity/tables` answers which tables changed after a position (`<seq>:<restore_count>`); when the view shows only some of them, read again only when those changed. It reads no rows, only the latest operation kept for each table, so its cost depends only on the number of tables.
  - **Where the position comes from**: call it without `after` before reading the view's data, and keep `head_seq` and `restore_count` of its answer as the position. Taken before the read, the position can only be older than the data, so a change made while the view was read is asked about again, not missed.
  - **What it does not see**: a premise flag (`premise_changed`) and a derived table computed at read time are worked out when read, and a linked table is not in the log; a view showing them reads them again on its own schedule. When `sv` in the answer changed, the slot's structure changed: read the catalog again.
- **To know who changed what, operation by operation**: `GET /v1/activity` gives the operations after a position (who, when, which tables), and with `exclude_actor=self` only what others did. To see the values, call `changes` of `history` on the tables it names.

Ask when the person opens the view or comes back to it. While it stays open, long poll with `wait_ms` of `GET /v1/activity` (at most 30 seconds), which returns only when there is a new operation, instead of polling every second. A connection has 2 long polls at a time in one server process, so tabs that share a token share those 2; let them share one long poll. Two entries ask for a new baseline with `tables` (no `after`): a whole slot's deletion cancelled, and the connection's own range changed (then read `GET /v1/slots` for the slots it can now see); a whole slot's deletion confirmed means the slot is gone from the view. A 410 `handle_expired` (`restored`) means the tenant was restored or imported: rebuild the baseline and read on from `current`. A script uses `saveslot activity list --follow --json`, stores each line's `position`, and reads on from there after a break.

## 3. Page large tables, and ask only for the fields used

- `query` returns a page: `limit` rows (default 20, at most 200), and `next_cursor` when there are more. Read the next page when the person scrolls to it, not all pages up front.
- Name the fields the view shows in `fields`; leave out the rest.
- Narrow with `where`, and on a state table with `valid_at` or `valid_during`, rather than reading everything and filtering in the app.

## 4. Do not send again a request refused for an unknown name

A request naming a table or a field the slot does not have is refused with `unknown_table` or `unknown_field` (HTTP 404). The error carries `name`, the name not found, and `nearest`, at most three visible names close to it. The answer stays the same until the schema changes, so sending the same request again only spends the budget. Instead:

- read the catalog again: the table may have been renamed, or the app's copy of the schema is old;
- or correct the name, with `nearest` as a hint;
- or stop asking for it: the person may not track that table, and the view shows nothing there.

saveslot's own HTTP client (`packages/client`) does this by itself: it remembers such a refusal and does not send the same request again for a minute, or until it changes a schema itself, whichever comes first; a name made known another way (a draft confirmed elsewhere, a table created through another client) is seen within that minute.

## 5. Respect `Retry-After`

| Answer | What it means | What the app does |
|---|---|---|
| 429 `rate_limited`, with `Retry-After` | Too many requests for the account (`quota`), or too many in flight (`busy`). Nothing was done | Wait the seconds `Retry-After` says, then send the same request again |
| 503 `unavailable`, with `Retry-After` | The account cannot be served for now (it is busy, being imported into, the service is starting or stopping). Nothing was done | The same |
| 503 `unavailable`, without `Retry-After` | It cannot succeed on a retry (for example, no provider of that linked table is configured) | Do not send it again; show the error |

Give up after a few tries, and give up at once when `Retry-After` is long: when to try again is then for the person to decide. A connection that broke before an answer is another case: the request may have been done. Send a write with an `Idempotency-Key`: a write already done, sent again with the same key, returns its first receipt instead of being written again (chapter 5).

saveslot's own HTTP client does this by itself: it waits out a `Retry-After` of up to 30 seconds and sends the same request again, three times at most by default; a 429 without `Retry-After` it sends again after a short backoff (0.5, 1 and 2 seconds).

## 6. Count an app's requests before shipping it

[`scripts/count-requests.ts`](../../scripts/count-requests.ts) runs an app's flows against a local saveslot service and says, for each flow, how many requests it sent. It needs no package of the repository: copy it, or run it from a clone.

It stands between the app and the service: it listens on a loopback port, passes each request on to the service as it is (the app's token included, written nowhere), and counts. Each flow is a command it runs with `SAVESLOT_COUNT_URL` set to its address; the app sends its requests there instead of to the service.

Describe the flows in a file, each a name and a command with its arguments (run without a shell, in the file's directory):

```json
{
  "flows": [
    { "name": "open the dashboard", "run": ["node", "app.js", "dashboard"] },
    { "name": "add an expense", "run": ["node", "app.js", "add", "12.50", "lunch"] }
  ]
}
```

Start a local service (`saveslot start`), issue the app a token (`saveslot connect http --name "Laptop · My app"`), and run:

```
$ node scripts/count-requests.ts --to ~/.saveslot/run/saveslot.sock flows.json
open the dashboard: 9 requests, 18.4 KB answered, exit 0
  5  POST /v1/query
  2  GET /v1/slots/spending/tables/expenses
  1  POST /v1/sql
  1  GET /v1/slots
  the same request 2 times: GET /v1/slots/spending/tables/expenses

add an expense: 3 requests, 2.1 KB answered, exit 0
  1  GET /v1/slots/spending/tables/expenses
  1  POST /v1/query
  1  POST /v1/writes
```

`--to` is the local service's socket, or a server mode on this machine (`http://127.0.0.1:8080`); nothing else. `--json` writes the same numbers as JSON, `--timeout <seconds>` stops a flow that takes longer (300 by default). The exit code is 1 when a flow's command did not exit 0.

What to look for in the report:

- **The same request more than once** in a flow: a catalog or a table read on every refresh (sections 1, 2), or a refused request sent again (section 4).
- **Many `query` requests** in a flow that shows one view: pages read up front, or rows read to be added up in the app (sections 1, 3).
- **Answered 429 or 503**: the flow already runs into the account's limits on a quiet machine.
- **Refused for an unknown name**: the app asks for a table or field the slot does not have.

The numbers to compare are those of one flow before and after a change; there is no target count that is right for every app.

## 7. Show several sources on one page

Use `saveslot artifact create training dashboard.json --additional-slots nutrition` to show training and meals together. Qualify tables, for example `training.sessions` and `nutrition.meals`. The primary source training sets the time zone for date parameters. A connection needs both sources. The source set is fixed. Keep the queries unchanged when editing layout.

Check `query_versions` for the schema each query used. If `source_versions` is absent, check for failed or skipped queries and for schema changes between queries. Compute totals and their parts in one query when they must agree.

When an owner refreshes a page backed by stored data, an unchanged check can skip the queries across all sources. A query that reads the clock or a linked table requires a fresh evaluation. Connections evaluate every time.
