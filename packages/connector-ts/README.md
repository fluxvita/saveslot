# @fluxvita/saveslot-connector-ts

[中文](README.zh-CN.md)

The TypeScript SDK for writing SaveSlot **connectors**.

A connector is a program that writes into the user's SaveSlot as a connection, on their behalf: typically it collects one kind of record from an external system (a mailbox, a fitness service, a bank export) and stores it in a **slot**, where every agent the user works with can read it, with its full history.

With this SDK you write only the business side: how to reach the external system, and how one of its records maps to a row. The SDK does everything that touches SaveSlot: it creates the slot you declare, checks its tables and fields are there, writes your records in batches with idempotency keys, retries when the service is busy, and sets the request headers.

This is the TypeScript side only. SDKs for other platforms and languages are developed in a separate repository; they talk to the same service in the same way.

## Install

```sh
npm install @fluxvita/saveslot-connector-ts
```

It is released on a version line of its own, from 0.1.0, apart from the SaveSlot packages (the service and the command line). Before 1.0 a minor version may change its interface; a patch version does not. Node.js 24.22.1 or later on the 24 line, or 26.12.1 or later; it uses only the runtime's `fetch`.

**Which connector-core.** 0.2.x works with [`@fluxvita/saveslot-connector-core`](../connector-core/README.md) 0.3.x, which takes `revoke`, keeps `labels`, and adds tables and optional fields to a layout already made. Against the service itself, `revoke` is refused and `labels` are left out (see [`init()`](#init)). Against connector-core 0.1.x or 0.2.x, everything works but adding to a layout already made, which it refuses (`not_in_this_version`). 0.0.1, from before `revoke`, has none of these.

## What you need from the service

The service runs in one of two modes, and the SDK works with both:

| | Local mode | Server mode |
|---|---|---|
| Started with | `saveslot start`, on the user's computer | `saveslot server start`, on a server (self-hosted or hosted) |
| Reached at | A **unix socket** only, `~/.saveslot/run/saveslot.sock`, from the same computer | Its HTTPS address, from anywhere |
| `setBaseUrl` | Any `http://` URL | The server's address, e.g. `https://saveslot.example.com` |
| `setFetch` | Needed: a `fetch` that goes over the socket (below) | Not needed: the runtime's `fetch` |
| `platforms` | `Cloud`, for a program on that computer | All of them |

- **A credential.** Issue one for your connector:

  ```bash
  saveslot connect http --name "Mail · connector"
  ```

  For a server, log in to it with the command line and name its profile: `saveslot connect http --profile <profile> --name "Mail · connector"`. The token does not expire; the user can revoke it. The SDK takes one token and does not renew it, so an OAuth access token, which expires, is not suited to a connector that keeps running.

  The default scopes include `saveslot.schema`, which `init` needs to create the slot or to add to it. Once the slot is as the connector declares it, you can issue a credential without the schema scope with `--scope -schema`.

  Without `--slots`, the credential sees every slot, those created later included. With `--slots mail`, it sees only that slot: it writes to it, and with the schema scope adds tables and optional fields to it, but it cannot create a slot. Let a credential of every slot run `init` once, or create the slot yourself, then issue the limited one. For a limited credential a slot outside its range is as one that does not exist, so `init` tries to create it and rejects with `insufficient_scope`.

- **In local mode, a way to reach the socket.** Node's `fetch` cannot connect to a unix socket, so give the SDK one that can with `setFetch`, and any `http://` base URL:

  ```ts
  import { request } from "node:http";

  /** A `fetch` that sends every request to the service listening on `socketPath`. */
  export function socketFetch(socketPath: string): typeof fetch {
    return (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      // A Buffer, not a string: Node writes the head together with a first string chunk in that
      // chunk's encoding, which would turn header values already UTF-8 into UTF-8 twice.
      const body =
        init.body === undefined || init.body === null ? undefined : Buffer.from(String(init.body));
      return await new Promise<Response>((resolve, reject) => {
        const req = request(
          {
            socketPath,
            method: init.method ?? "GET",
            path: url.pathname + url.search,
            headers: Object.fromEntries(new Headers(init.headers)),
            ...(init.signal ? { signal: init.signal } : {}),
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("error", reject);
            res.on("end", () => {
              const headers = new Headers();
              for (const [k, v] of Object.entries(res.headers)) {
                if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
              }
              const status = res.statusCode ?? 0;
              const empty = status === 204 || status === 304;
              resolve(new Response(empty ? null : Buffer.concat(chunks), { status, headers }));
            });
          },
        );
        req.on("error", reject);
        req.end(body);
      });
    }) as typeof fetch;
  }
  ```

  The SDK's own tests reach the real service with this same function.

## Develop a connector in four steps

The example syncs a mailbox into a slot `mail`, one row per message.

### 1. Describe the connector

```ts
import { type ConnectorManifest, ConnectorPlatform } from "@fluxvita/saveslot-connector-ts";

const manifest: ConnectorManifest = {
  id: "com.example.mail",
  name: "Mail",
  description: "Messages received in a mailbox.",
  logo: "https://example.com/mail.png",
  version: "1.0.0",
  publisher: "Example",
  platforms: [ConnectorPlatform.Cloud],
};
```

| Field | Required | |
|---|---|---|
| `id` | Yes | Unique identifier, e.g. `com.example.mail`. Also the task of its writes, shown in the slot's history |
| `name` | Yes | Display name |
| `description` | Yes | What the connector collects |
| `logo` | Yes | The logo's URL, or a `data:` URI |
| `version` | Yes | Version, e.g. `1.0.0` |
| `publisher` | Yes | Who publishes it |
| `platforms` | Yes | Where it runs: one or more, none twice, from `ConnectorPlatform`: `Cloud` (`cloud`: a server, script or cloud function), `IOS`, `Android`, `Flutter`, `ReactNative`. `cloud` works in both modes; a connector on a device needs server mode, since the local service is reached from its own computer only |
| `packages` | Device platforms | The package address (package name or app-store address) of each platform listed except `cloud` |
| `homepage` | No | Homepage or documentation |

### 2. Declare the slot and the tables

Implement `ConnectorProvider`. The SDK hands you a `SchemaBuilder`; add the slot and its tables and return it.

```ts
import type { ConnectorProvider, SchemaBuilder } from "@fluxvita/saveslot-connector-ts";

class MailProvider implements ConnectorProvider {
  defineSchema(schema: SchemaBuilder): SchemaBuilder {
    return schema.addSlot("mail", "Asia/Shanghai").addTable({
      name: "messages",
      description: "One message received",
      time: { type: "event", field: "received_at" },
      fields: [
        { name: "message_id", type: "text", required: true, description: "The Message-ID header" },
        { name: "received_at", type: "zoned_datetime", required: true, description: "When it arrived" },
        { name: "sender", type: "text", description: "The sender's address" },
        { name: "subject", type: "text", description: "The subject line" },
      ],
    });
  }
}
```

| Table | Required | |
|---|---|---|
| `name` | Yes | Letters, digits and underscores, starting with a letter, at most 63 characters; unique in the slot regardless of case |
| `description` | Yes | What one row is |
| `labels` | No | What the table is called in people's languages, by BCP 47 language tag: `{ en: "Messages", "zh-CN": "邮件" }`; see [Names in people's languages](#names-in-peoples-languages) |
| `time` | Yes | `{ type: "event", field }`: each row is one thing that happened at `field` (a required `date` or `zoned_datetime`); `{ type: "state", granularity }`: entities whose values change over time; `{ type: "none" }`: no time |
| `fields` | Yes | The fields |
| `entityKey` | State tables | An entity's natural key (required fields) |
| `duplicateKeys` | No | Sets of fields that mark a suspected duplicate: an item for the user, not a refusal |
| `together` | No | Fields that conflict as one unit |
| `externalKey` | No | Event and timeless tables: the fields that identify a record in the system it comes from, e.g. `["origin", "external_id"]` (1–4 `text`, `enum` or `integer` fields, not in `together`). Records of the table are then written by this key; see [Writing by source key](#writing-by-source-key) |

| Field | Required | |
|---|---|---|
| `name` | Yes | As for table names |
| `type` | Yes | `text`, `integer`, `decimal`, `boolean`, `enum`, `date`, `zoned_datetime`, `quantity`, `ref` |
| `description` | Yes | What the field holds |
| `labels` | No | What the field is called in people's languages, as for tables |
| `required` | No | Whether every row must have it |
| `unit` | `quantity` | From the unit vocabulary, e.g. `km`, `min`, `CNY` |
| `values` | `enum` | The allowed values |
| `min` / `max` | No | The range |
| `ref` | `ref` | The table pointed at in the same slot: `{ table, target: "row" \| "entity" }` |

Aliases come with a later version of the service, which refuses them today; this version of the SDK leaves them out. See [Current limits](#current-limits).

#### Names in people's languages

`labels` say what a table or a field is called in people's languages, so a host can show "Weight" or "体重" rather than `kg` when someone reads a source's records or picks what to take from it. Keys are BCP 47 language tags (`en`, `zh-CN`, `zh-Hant`), values 1–200 characters; `defineSchema` throws `invalid_schema` otherwise. Give at least `en`: a host falls back to it, then to the description.

Fields many sources share are ready in `commonFields`, with their labels: `startAt` (`start_at`, when the record started), `endAt` (`end_at`), `sourceApp` (`source_app`, the app that wrote it) and `device` (`device`). Use one as it is, or changed:

```ts
import { commonFields } from "@fluxvita/saveslot-connector-ts";

fields: [
  { name: "record_id", type: "text", required: true, description: "The store's ID", labels: { en: "ID", "zh-CN": "编号" } },
  { ...commonFields.startAt, required: true },
  commonFields.endAt,
  commonFields.sourceApp,
],
```

Labels are for connector-core, which keeps them with the layout and gives them to the host. A slot's own schema has no labels: when the SDK talks to the service itself, the service refuses the key, and `init` creates the slot again without any labels.

### 3. Map your records

Extend `SlotRecord`: say which table the record goes into and what its fields are.

```ts
import { SlotRecord } from "@fluxvita/saveslot-connector-ts";

interface FetchedMessage {
  messageId: string;
  /** RFC 9557 text, e.g. "2026-11-18T09:00:00+08:00[Asia/Shanghai]". */
  receivedAt: string;
  from: string;
  subject: string;
}

class MailMessage extends SlotRecord {
  readonly #m: FetchedMessage;
  constructor(m: FetchedMessage) {
    super();
    this.#m = m;
  }
  table() {
    return "messages";
  }
  fields() {
    return {
      message_id: this.#m.messageId,
      received_at: this.#m.receivedAt,
      sender: this.#m.from,
      subject: this.#m.subject,
    };
  }
}
```

Values are written as the operation contract writes them: text for `text` and `enum`, `{ value: "5", unit: "km" }` for a `quantity`, RFC 3339 / RFC 9557 text for times.

### 4. Set up the SDK and write

```ts
import { homedir } from "node:os";
import { join } from "node:path";
import { ConnectorClient } from "@fluxvita/saveslot-connector-ts";

// Once, in the entry file: build() makes the one instance of the process.
const sdk = ConnectorClient.builder()
  .setManifest(manifest)
  .setCredential(process.env.SAVESLOT_CREDENTIAL!)
  .setBaseUrl("http://saveslot.local")
  .setFetch(socketFetch(join(homedir(), ".saveslot/run/saveslot.sock")))
  .setProvider(new MailProvider())
  .build();

// Creates the slot with its tables if it does not exist, and checks its tables and fields are there.
await sdk.init();

// Your business code: the unfinished run's id, or a new one when the last run succeeded,
const runId: string = await currentRunId();
// and the messages of this run, fixed when the run starts (IMAP, Gmail API, …).
// A retry of the run sends these same messages, in the same order, under the same runId.
const messages: FetchedMessage[] = await loadRun(runId);

// Name the run: if it fails halfway and is retried with the same key, nothing is written twice.
const result = await sdk.write(
  messages.map((m) => new MailMessage(m)),
  { key: `mail-${runId}` },
);
console.log(result); // { records, created, updated, unchanged, awaiting, skipped, replayed, pending }
```

In a table without a source key, as `messages` here, every record is a new row: the connector keeps its own cursor (the last message it wrote) and writes each record once. A table with a source key can take the same records again on every sync; see [Writing by source key](#writing-by-source-key).

A key names one set of records. A retry with the same key must send the same records in the same order: fix the window of a run when it starts (say, the messages after the cursor, at most 1,000) and keep it, and its `runId`, until the run succeeds; only then move the cursor and start a new run with a new `runId`. Taking "new mail since last time" again on the retry gives other records under the same key: the parts already applied are replayed, then the service refuses the first part that differs, and `write` rejects with `key_reused`, whose `written` says what had been applied.

Other files do not pass `sdk` around; `ConnectorClient.with()` gives them the same instance:

```ts
// sync-job.ts
import { ConnectorClient } from "@fluxvita/saveslot-connector-ts";

export async function syncInbox(runId: string) {
  const messages = await loadRun(runId); // the same messages on every try of this run
  return ConnectorClient.with().write(messages.map((m) => new MailMessage(m)), { key: runId });
}
```

Keep the mailbox's own credentials in your secret store, never in the slot.

### Writing by source key

When the system a connector reads gives each record a stable ID, declare it as the table's source key (event and timeless tables only):

```ts
schema.addSlot("rides", "Asia/Shanghai").addTable({
  name: "rides",
  description: "One ride taken",
  time: { type: "none" },
  externalKey: ["origin", "ride_id"],
  fields: [
    { name: "origin", type: "text", required: true, description: "The app the ride is from" },
    { name: "ride_id", type: "text", required: true, description: "The ride's ID in that app" },
    { name: "fare", type: "quantity", unit: "CNY", description: "What it cost" },
  ],
});
```

Records of that table are written by their key, and every sync can send the whole window again:

- The first time a key is written, it adds a row (`created`).
- Sent again as it was last delivered, it records nothing (`unchanged`): no event, nothing in the slot's history.
- Sent with a field changed in the source, it updates that field (`updated`).
- A field the user changed in SaveSlot since the last delivery is not overwritten: the source's change to it becomes a candidate, an item for the user to decide (counted in `pending`); fields the source did not change are left as the user set them. The record is `updated` when another of its fields took effect, and `awaiting` when none did.
- A row the user revoked is not written back (`skipped`), nor a key held by a deletion that can still be undone.

Each record must have a value for every key field and at least one other field, and one call must not hold two records with the same key in one table; `write` checks these before sending anything. Put a field naming the source system in the key (`origin` here) when more than one system writes the table: their IDs can be the same. A record whose key values are not those of any row adds a row: when the source gives a record a new ID, the row of the old one stays.

A `key` on the call still makes a retry of the same records safe, but is not needed to avoid duplicate rows here: the source key does that.

## API

### `ConnectorClient.builder()`

| Setter | |
|---|---|
| `setManifest(manifest)` | Required. |
| `setCredential(credential)` | Required. Sent only in `Authorization`; never in an error message. `build()` refuses one with characters a token cannot have (white space, a line break). |
| `setBaseUrl(url)` | Required. A server's address; with the local service, any `http://` URL together with `setFetch`. |
| `setProvider(provider)` | Required. Your `ConnectorProvider`. |
| `setHeaders(headers)` | Extra headers on every request, e.g. tracing. They cannot replace the SDK's own. |
| `setFetch(fetch)` | The transport; the global `fetch` by default. |
| `setTimeout(ms)` | Request timeout: a whole number above 0 (30 000). |
| `setRetries(n)` | Tries after no answer, 429 or 503: 0 to `MAX_RETRIES` (10); 4 by default. |

`build()` checks the settings and throws `invalid_config`, naming the setting in `details.field`. It makes the one instance of the process and returns it; building again throws `already_built`.

### `ConnectorClient.with()` and `ConnectorClient.reset()`

- `with()`: the instance `build()` made, from any file. Throws `not_built` before `build()`.
- `reset()`: forgets the instance, so it can be built again with other settings; also for tests.

### `init()`

1. Calls `defineSchema`.
2. Reads the slot; this also checks the service accepts the credential.
3. If the slot does not exist, creates it with all its tables in one schema draft. A service that refuses `labels` (the service itself: only connector-core keeps them) gets the draft again without them.
4. If the slot exists and lacks declared tables, or declared optional fields of its tables, adds them in one schema draft (see below).
5. Checks each declared table is there with its declared fields and its declared source key (none when none is declared); if not, rejects with `schema_mismatch` listing what differs, and changes nothing. It compares names only, not field types or whether a field is required: a field of another type in an existing slot shows at `write`, as the service's refusal.

It resolves with `{ pending }`: `null`, or the draft of step 4 when it waits for the user (below).

**A connector that grows.** A later version of a connector may declare more than the slot an earlier one made: new tables, and new optional fields of its tables. `init` reads the slot's schema document (`GET /v1/slots/{slot}/schema`) and sends it back as a draft on that version (`base_version`), listing only the tables it adds or adds fields to: each table the slot has as the slot has it, with the new fields after its own, and each new table as declared. The credential needs `saveslot.schema` for it. Records written before read the new fields as absent. When another installation changed the slot first (`draft_outdated`), `init` reads it again and drafts again on that, so connectors updated at once on several devices add each thing once.

Nothing else is changed in a slot that exists. A required field the slot lacks, a source key other than the slot's, a field of another type: `schema_mismatch` (the first two at `init`, before anything is sent), or the service's refusal. Declare what the slot has, or write to a new slot.

| Against | New table | New optional field on a table never written | New optional field on a table written |
|---|---|---|---|
| connector-core | Applied | Applied | Applied |
| The service | Applied | Applied | Waits for the user's confirmation: the table is rebuilt with the field once they confirm |

When the draft waits for the user, `init` still succeeds: `pending` (also the `pending` property) names the draft and the tables it adds to. Those tables are not written to until it applies, `write` and `revoke` reject with `schema_pending` for them, and the other tables are written as usual. Call `init()` again to find out: it reads the slot again without sending the draft again, and gives `pending: null` once it applied. A process started again sends the draft again, which takes the place of the one waiting. A draft the user rejects is not told apart from one still waiting in this version: in the same process `init()` neither sends it again nor says it was rejected, and its tables answer `schema_pending` until the process is started again, which sends the draft again and so asks the user again.

Every other method rejects with `not_initialized` until `init` has succeeded.

### `write(records, { key?, task? })`

Groups the records by table and writes them, at most 100 to a write: as inserts, or by source key for a table that declares one. `key` names the call: the same call sent again with the same key within 24 hours is applied once, and its records come back in `replayed` instead of `created`. Each write sends `<key>.<table>.<n>` as its idempotency key, at most 256 characters; every key, the task and every record are checked before anything is sent, so keep `key` short (a UUID, or a run name).

A retry with the same `key` must send the same records in the same order (see the example above). Other records under a key already used reject with `key_reused`. Any error after sending has started carries `written`, with the same fields as the result: what the call had applied before the error. When the service refuses one of the writes and names some of its records, the error's `records` gives their indexes in the array given to `write` (`details` keeps the service's own indexes, which count within that write), and the message names them too.

| Result | |
|---|---|
| `records` | Records given. Each is counted once below, in `created`, `updated`, `unchanged`, `awaiting`, `skipped` or `replayed` |
| `created` | Rows added by this call |
| `updated` | By source key: records that changed the row their key found |
| `unchanged` | By source key: records that brought nothing new; nothing was recorded for them |
| `awaiting` | By source key: records none of whose fields took effect, some of them waiting for the user (a candidate, or a change to confirm); the items are in `pending` |
| `skipped` | By source key: records not written because the user revoked their row, or a deletion that can still be undone holds the key |
| `replayed` | Records in writes the service had already applied under the same key: not written again |
| `pending` | Items left for the user to resolve (suspected duplicates, conflicts) |

### `revoke(records, { key?, task? })`

Tells that the source deleted records: one revoke by source key for each record, grouped by table, at most 100 to a write. Each record names its table and its source key's values; other fields are ignored. Only tables that declare a source key can be revoked from. `key` makes a retry safe, as for `write`.

The result counts each record once: `revoked` (taken away), `absent` (not there, or already revoked) or `replayed`.

[`@fluxvita/saveslot-connector-core`](../connector-core/README.md) takes revokes by source key; the service does not yet, and refuses them.

### Request headers

| Header | Set by |
|---|---|
| `Authorization: Bearer …` | The credential |
| `User-Agent` | `saveslot-connector-ts/<SDK version> (<manifest id>/<manifest version>)` |
| `X-Task-Id` | The manifest's `id`, or the `task` of a call; shown in the slot's history |
| `Idempotency-Key` | Generated per write, or derived from the `key` of a call |
| `Content-Type`, `Accept` | `application/json` |

Header values go out as UTF-8 bytes: a task such as `整理账单` is sent as it is. `Retry-After` is followed up to `MAX_WAIT_MS` (60 s).

### Errors

Everything throws or rejects with `SaveslotError`. `code` is the service's error code (`unauthenticated`, `insufficient_scope`, `validation_failed`, `not_in_this_version`, …) or one of the SDK's own:

| Code | |
|---|---|
| `invalid_config` | The builder was set up wrong |
| `invalid_schema` | `defineSchema` declared something unusable |
| `schema_mismatch` | The slot lacks a declared required field (which `init` does not add), or a table's source key is not the declared one |
| `schema_pending` | Creating the slot waits for the user's confirmation; or a write to a table a draft adding to it waits for |
| `not_built` | `ConnectorClient.with()` before `build()` |
| `already_built` | `build()` a second time; call `ConnectorClient.reset()` first to change settings |
| `not_initialized` | `init` has not succeeded |
| `unknown_table` | A record for a table not declared |
| `invalid_argument` | Without a `status`: a `task`, `key`, header value or record the SDK cannot send (`NaN`, an infinity, a BigInt, a cycle; a key field missing or null; only key fields; two records with the same source key); nothing was sent. With a `status`, the service refused the request |
| `key_reused` | `write` with a `key` already used with other records; `written` says what this call had applied before |
| `unreachable`, `bad_reply` | No answer, or an answer that is not the service's |

## Current limits

Limits of today's service (07-scope-v1), and so of this version of the SDK:

- **No aliases** (P2) on tables or fields.
- **An existing slot only grows**: tables and optional fields are added to it (see [`init()`](#init)), nothing in it is changed or dropped.
- Creating a slot needs a credential with `saveslot.schema` that is not limited to some slots (`--slots`).
- **Tested on Node.js only.** The SDKs for iOS, Android and Flutter are in the separate repository; this one has not been run in React Native.
