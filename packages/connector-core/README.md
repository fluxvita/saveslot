# @fluxvita/saveslot-connector-core

[中文](README.zh-CN.md)

Keeps what connectors report, per account, in a database of its own, and syncs the parts a slot subscribes to into that slot.

A connector written with the connector SDK (`@fluxvita/saveslot-connector-ts`, or its Android, iOS and Flutter translations) reaches connector-core the way it reaches the service: by a base URL and a credential. What it declares and writes is kept here, as a mirror of its source, and is not written to the service. A slot of the service takes part of it by subscribing: the tables and fields it wants go into a table of its own, by source key, and follow the source's changes.

connector-core is a library, not a service: a host server creates it, mounts it where connectors reach it, and calls it from its own routes for the signed-in user. It calls the service over HTTP only, like any other caller.

## Install

Not on npm yet: a private package of this repository for now. Node.js 24 or later.

## Set it up in a host

```ts
import { PGlite } from "@electric-sql/pglite";
import { createConnectorCore, pgliteDatabase } from "@fluxvita/saveslot-connector-core";

const core = createConnectorCore({
  database: pgliteDatabase(new PGlite("./connector-core")), // or pgPoolDatabase(pool) for PostgreSQL
  schema: "connector_core",                                   // its tables go in this schema
  key: secretKey,                                             // 32 bytes: seals records and tokens at rest
  saveslot: { baseUrl: "https://saveslot.example.com/" },     // the service the subscriptions write to
});
await core.migrate();

// Where connectors reach it: any path that ends with the service's own path.
app.all("/connector/v1/*", (c) => core.handle(c.req.raw));

// On a timer: brings up to date any subscription a failed sync left behind.
setInterval(() => void core.catchUp(), 60_000);
```

A host that runs more than one process should call `catchUp` from one of them at a time; connector-core starts no timers of its own.

## Connect a connector

The host calls this for its signed-in user, and hands the credential to the connector:

```ts
const { connection, token } = await core.connect({
  account,                  // who is signed in, as the host knows them
  source: "health-connect", // the kind of source: one source account per account and kind
  installation,             // a device installation or a vendor authorization
  label: "Pixel 9a",
});
```

The connector then builds its SDK with `setBaseUrl("<host>/connector/")` and `setCredential(token)`, and calls `init` and `write` as usual.

- Every table a connector declares must have a source key (`externalKey`): records are kept by the ID the source gives them.
- `write` keeps a record once: the same record again is `unchanged`; a changed one is `updated`.
- `revoke` (in the SDK) tells that the source deleted records.
- A credential that is unknown, or whose connection was disconnected, is `401 unauthenticated` on every call, and the SDK does not retry it: the host signs the user in again and connects again for a new one.
- A connector's layout cannot be changed once made, in this version.

## Subscribe a slot

```ts
const [source] = await core.sources(account); // source accounts, their tables and fields
await core.subscribe({
  account,
  sourceAccount: source.id,
  sourceSlot: "health",
  sourceTable: "sleep",
  fields: ["started_at", "minutes"],
  targetSlot: "sleep",
  targetTable: "nights",
  // A connection of the service issued in the user's session for this subscription only.
  connection: { token, id },
});
```

`subscribe` creates the target table in the slot (the chosen fields, the source key and an `origin` field naming the source account, keyed by `origin` and the source key) and fills it. After that, every change the connector reports reaches it:

- New and changed records are written by source key. The service's rules apply: a field the user or an agent changed is kept, both sides changed is a conflict for the user, a row the user revoked is not written back.
- A record deleted at the source revokes its row at the version the last sync wrote. A row the user changed since is not taken away: the revoke waits for the user.
- A sync that fails keeps its position and is tried again on the next change or `catchUp`.

`unsubscribe` stops it and returns the service connection for the host to revoke; the rows already synced stay. `subscriptions(account, slot)` gives each one's last sync, error and how many changes it is behind.

## Remove an account

`forgetAccount(account)` deletes everything kept for it: connections, records and subscriptions. Rows synced into slots are the service's.
