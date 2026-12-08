# 13 · Self-hosting

English · [简体中文](../zh-CN/guide/13-self-hosting.md)

This chapter is for people who run saveslot server mode on their own servers: what to prepare, how to start it, how to create accounts, how agents connect, and what to watch for in backup and restore. Self-hosting and our cloud service are the same code and the same set of configuration items; the differences are in chapter 11, section 1.

Specification: [`../spec/02-architecture.md`](../spec/02-architecture.md) §9 "Tenants and hosting" (including "Prerequisites for self-hosting"); the commands and the configuration are in [`../spec/06-cli.md`](../spec/06-cli.md) §4.1 "Operations commands for self-hosted servers" and "Server mode configuration".

## 1. What to prepare

| What | Description |
|---|---|
| saveslot | `npm install -g @fluxvita/saveslot`, or pull the container image `ghcr.io/fluxvita/saveslot:<version>` (linux/amd64 and linux/arm64, published with the npm packages for every version). The image starts as `saveslot server start`, listens on `0.0.0.0:8080` inside the container, and holds no key or password; [`deploy/compose.yaml`](../../deploy/compose.yaml) is an example of it running with PostgreSQL on one host (it uses the latest release; set `SAVESLOT_VERSION` to use another). To build the image yourself, use [`deploy/build-image.sh`](../../deploy/build-image.sh) |
| PostgreSQL 18 | One database per user, plus one control database (it stores accounts, credentials, the tenant catalog and the deletion register). Both can be on the same instance |
| A database role | See below |
| A public address | The HTTPS address that agents and the command line connect to, for example `https://saveslot.example.com`. TLS is handled by the reverse proxy in front of it; the saveslot process itself listens on plain HTTP |
| Outbound connections that can reach the public internet directly | Remote authorization has to fetch the client's document (for example ChatGPT's) from the client's own domain, and saveslot connects only to public addresses. Outbound traffic must not go through a proxy that resolves domain names to reserved addresses such as `198.18.x.x` (fake-IP mode); otherwise every such request is rejected |
| A place to keep keys | The handle signing key is a file that you look after; put it where only the user running saveslot can read it, or mount it in as a container secret |
| Backup | The control database and all tenant databases must be backed up together (section 5) |

### What privileges the database role needs

saveslot does not need a superuser. The role it uses must:

- Own the control database: `saveslot server init` creates tables in it.
- Have `CREATEDB` and be able to connect to the maintenance database (by default `postgres`): for every user created, saveslot creates one database on the instance, and that database is owned by it.

```sql
CREATE ROLE saveslot LOGIN CREATEDB PASSWORD '…';
CREATE DATABASE saveslot_control OWNER saveslot;
```

So some managed PostgreSQL services (database services from cloud vendors) cannot be used: ones that give you a single database and no `CREATEDB` are not supported in the first version.

**Plaintext left behind after a deletion needs four more grants.** After a privacy deletion comes due, saveslot has to make sure the deleted plaintext cannot be found in the database files either (including the write-ahead log). The fastest way is to clean in place; it needs a few more grants for this role, and the instance must also turn off reuse of write-ahead log segments:

```sql
GRANT pg_maintain TO saveslot;
GRANT pg_checkpoint TO saveslot;
GRANT EXECUTE ON FUNCTION pg_switch_wal() TO saveslot;
-- Run as a superuser (or write it into postgresql.conf directly), then reload the configuration:
ALTER SYSTEM SET wal_recycle = off;
SELECT pg_reload_conf();
```

If any one of them is missing, saveslot does no in-place cleanup: the erased text stays in the database's files and the instance's write-ahead log until the next cleanup once you have supplied the grants. The service log records `residue_cleanup_not_done` with which item is missing, and never reports the cleanup as done. saveslot checks these items at startup. Managed PostgreSQL (database services from cloud vendors) mostly cannot give these grants, in which case the residue cannot be cleaned; rebuilding this user's database in the same instance ([decision record](../zh-CN/process/decisions/residue-cleanup-managed-postgres.md)) is another approach, which saveslot does not offer yet. These steps act on the whole instance: switching log segments and checkpoints affect other databases on the same instance.

**In-place cleanup waits until nothing can still see the erased rows.** Before each rewrite it waits until whatever can still see the erased rows is gone: another session's snapshot or transaction, a prepared transaction, a replication slot. It reads three system views, `pg_stat_activity`, `pg_prepared_xacts` and `pg_replication_slots`, which are open to every role by default and need no further grant (`pg_read_all_stats` is not needed); do not revoke `SELECT` on them, or the cleanup never completes. Each wait lasts at most a minute; when it runs out, this run does not count and is tried again later, and `saveslot doctor` and `saveslot status` have a line reminding of it. These keep it waiting for good:

- Transactions that do not end for a long time: of this database, and of any database once they have written something; prepared transactions neither committed nor rolled back (they stay in `pg_prepared_xacts`), whichever database they are in.
- A logical replication slot on the instance (for change data capture, say): while its consumer lags behind, the cleanup of every database waits for it, whichever database the slot is of. Drop slots that are not used.
- **A high-availability standby**: when a standby is connected to the primary through a physical replication slot and runs with `hot_standby_feedback`, the slot's `xmin` follows the oldest query on the standby, and a long query there keeps the primary's cleanup waiting. The cleanup does not leave that slot out: a query on the standby can still see those rows, and a rewrite then would copy them into the new file as they are. The remedy is to keep queries on the standby from running long: set `statement_timeout` and `idle_in_transaction_session_timeout` on it, and run long queries elsewhere; or turn the standby's `hot_standby_feedback` off, at the cost of its queries possibly being cancelled when they conflict with the primary's cleanup. With a managed service, whether these settings can be changed is up to the provider.

> 0.2.0 does not provide privacy deletion yet, so these grants are not used now and saveslot does not check them; `saveslot doctor` checks local mode only and does not report this item.

## 2. Configuration

Server mode reads only environment variables; it does not read the `config.toml` of local mode.

| Variable | Content | Example |
|---|---|---|
| `SAVESLOT_CONTROL_DATABASE_URL` | The control database | `postgres://saveslot@db:5432/saveslot_control` |
| `SAVESLOT_CELL_DATABASE_URL` | The instance that holds the tenant databases; the database name is the maintenance database | `postgres://saveslot@db:5432/postgres` |
| `SAVESLOT_PUBLIC_URL` | The public address: `https://`, with no path and no trailing `/` (`http://` is allowed only for a trial run on the local machine where the host is a loopback address) | `https://saveslot.example.com` |
| `SAVESLOT_HANDLE_KEY_FILE` | The file of the handle signing key: `server init` generates it, and after that saveslot only reads it and never writes it | `/run/secrets/saveslot-handle-key` |
| `SAVESLOT_LISTEN` | The listen address, default `127.0.0.1:8080` | `0.0.0.0:8080` (inside a container) |
| `SAVESLOT_TRUSTED_PROXIES` | The addresses or ranges of your reverse proxy, comma-separated | `127.0.0.1`; `10.0.8.0/24` |
| `SAVESLOT_ALLOWED_ORIGINS` | The web origins that may call the HTTP interface directly from a browser, comma-separated; the default is empty, which allows no web page to make cross-origin calls (`/mcp` never allows them) | `https://console.example.com` |
| `SAVESLOT_SETUP_URL` | Optional: the page you wrote on connecting an agent to your deployment. When set, an agent that only has the MCP address finds it in the OAuth metadata | `https://saveslot.example.com/setup` |
| `SAVESLOT_HSTS` | Optional: makes browsers keep to https for your domain from then on. Write `max-age=<seconds>`, with `includeSubDomains` if wanted. When set, every answer carries `Strict-Transport-Security`; when not set, none does. Set it only when the whole domain is served over https (spec 06 §4.1) | `max-age=31536000; includeSubDomains` |
| `SAVESLOT_KNOWN_APPS` | Optional: a JSON file listing apps by name, icon and hosts. The authorization page shows such an app by its listed name and icon instead of the name it reports, when the request comes from one of its hosts; an entry can also name the company that runs the app and carry a notice per language (what it gets, for what, how to withdraw, with at most one `https` link to a privacy policy), both shown on the page (spec 06 §4.1 has the format) | `/etc/saveslot/known-apps.json` |

**By default saveslot listens only on the local loopback address.** It speaks only plain HTTP: if it listened on all network interfaces by default, anyone following the documentation to start an instance with no firewall could capture tokens in plaintext from the network. When the reverse proxy and saveslot are on the same machine, the loopback address is exactly enough. When running in a container, the reverse proxy is outside the container: write `SAVESLOT_LISTEN` explicitly as `0.0.0.0:8080`, and then hand only this port to the reverse proxy (for example, map it only to `127.0.0.1` of the host).

**In a production deployment, do not put origins such as `http://localhost` in `SAVESLOT_ALLOWED_ORIGINS`.** If you do, any web page under development on the local machine can call the interface across origins (although a token is still required).

**Set `SAVESLOT_TRUSTED_PROXIES` for the reverse proxy.** saveslot sees only the reverse proxy connecting to it; where a request really came from depends on the address the proxy writes into `X-Forwarded-For`, and saveslot trusts this header only when the connection comes from a proxy listed here. If it is not set, every request looks to saveslot as if it came from the single address of the proxy: when one person mistypes a password a few times, the login failure limit, which counts by source, blocks everyone.

When the proxy's address changes within a subnet, or there is a CDN in front of it, write ranges in the list: the subnet of the load balancer, and the egress ranges the CDN publishes. **The list must hold only your own proxies.** Any address inside the list can connect to saveslot directly and write `X-Forwarded-For` itself, posing as any source; so nothing else that can reach saveslot may be in those subnets. saveslot does not accept an entry such as `0.0.0.0/0` that covers every address.

**To match logs by request ID, have the proxy rewrite `X-Request-Id`.** When the connection comes from a proxy on the list and the request carries a well-formed `X-Request-Id`, saveslot takes it as the request's ID, writes it in the log and returns it in the answer; it cannot tell whether the proxy or the client wrote that value. CDNs and reverse proxies often pass on the `X-Request-Id` a client sent as it is, and then the value saveslot takes and writes in the log is the one the client chose. So to match logs by it, have one layer of the proxy chain overwrite or remove it: for example, a CDN's request header rewrite rule setting it to the CDN's own request ID; or, on your own reverse proxy, a new one written for every request, or the header removed so that saveslot makes one ([spec 02 §9 "Service log"](../spec/02-architecture.md)).

**Keep the list up to date with the egress ranges the CDN publishes.** A CDN's egress ranges change; when the list has not caught up, requests from a new egress are no longer skipped, and their source is taken to be that egress's address. This errs on the safe side (the source cannot be forged this way), but the users behind one egress share one allowance counted by source: failed logins and tries on the device code page are counted together.

**Dynamic client registration is on by default.** Hosts that cannot put a description under their own domain (such as Cursor) connect through it: the host first calls `/oauth/register` to register itself, then goes through authorization. Registering writes nothing to the database and is limited by source; the authorization page takes where the app returns to as its identity, and what the app asks for is ticked by default. A deployment used only within its own team, whose hosts all support client ID metadata documents, can set `SAVESLOT_OAUTH_DCR=off`; connections already authorized keep working. The client IDs it issues are signed with a key derived from the handle signing key and do not expire with time: one is accepted for as long as the key that signed it is still in the file. Some hosts (ChatGPT, for one) register once per connection and keep using that client ID, never registering again by themselves. **Removing an old key from the file is the one act that invalidates client IDs**: of those it signed, the ones never authorized, or whose grants have all ended (revoked, or the refresh token expired), are no longer accepted, and those hosts have to remove saveslot in the app and add it again; ones with a grant still in use are not affected.

Rate limiting is off by default in self-hosting. To limit by user, set `SAVESLOT_RATE_LIMIT` (requests per minute for each user); you can also set `SAVESLOT_RATE_BURST` (the most requests that can be sent in a row at one time; by default equal to the former).

**When exposed publicly, add a per-source rate limit on the reverse proxy for the endpoints under `/oauth/` and for the login page.** `SAVESLOT_RATE_LIMIT` counts per tenant and only covers requests that carry a token; these addresses can be reached without a token, so it does not cover them.

Self-hosting logs in with the built-in local accounts, and the three variables `SAVESLOT_IDENTITY_ISSUER`, `SAVESLOT_IDENTITY_LOGIN_URL` and `SAVESLOT_IDENTITY_KEYS_FILE` do not need to be set: they are for our cloud service to connect to its own account system (external login). Either all three are set or none is; if only some are set, saveslot refuses to start and does not quietly fall back to local accounts.

It is best to supply the password in the connection string through the PostgreSQL password file (`.pgpass`) or a container secret, rather than writing it into the variable itself.

**The handle signing key** is written by `server init` to the location that `SAVESLOT_HANDLE_KEY_FILE` points to (that directory must already exist), and after that saveslot only reads it, so it can be mounted read-only. The forms of the local accounts' login page are signed with a key derived from it too, so a login form one process gave is taken by another. saveslot does not rotate it by itself. The simplest change is to replace the whole file at once and restart, at the cost that the paging handles, deletion confirmations and login forms not yet submitted that were given before the change become invalid; callers only need to fetch them again.

To keep what was already given valid, change it in two steps. Which keys the file holds is one of the settings every process must share (see "Settings every process must share" below), so each step stops every process and starts them again:
1. Add a new key to the file and point `current` at it, keeping the old one. What is signed from then on uses the new key, and what was signed before the first step still verifies.
2. After an hour (a paging handle's validity; a login form's is only 30 minutes), remove the old one. Before removing it, think of the dynamically registered hosts: client IDs the old key signed whose grants have ended become invalid with it (see "Dynamic client registration is on by default" above). If there is no hurry to remove it, keep it; keeping it does not affect what is newly signed.

**Settings every process must share.** These must be the same in every process: `SAVESLOT_TRUSTED_PROXIES`, `SAVESLOT_PUBLIC_URL`, `SAVESLOT_ALLOWED_ORIGINS`, the login (the external login's issuer, login address and public keys), which keys the handle signing key file holds, and which PostgreSQL server holds the tenants' databases. saveslot records their hashes in the control database and compares them at start. The server holding the tenants' databases is told apart by its system identifier; a cluster cloned from production (a physical standby, a `pg_basebackup` copy) has production's identifier, so the fingerprint cannot tell a process pointed at the clone from one pointed at production: do not point a test setup on a clone of production at production's control database. To change one of them, stop every process, then start again: the first process up holds the "server is running" lock alone, records the new ones and writes `config_fingerprint_changed` in the service log, with the names of the settings that changed only; the processes started after it are compared with it. While another process runs, a process started with different settings refuses to start (exit code 5), the error naming the settings that differ.

**Upgrading to a version that changes the control database's format stops every process.** The control database's format does not change in a rolling update: stop the service, take a snapshot of the control database, then run the new version's `server start` (or `server init`), which upgrades the control database first: `server start` writes `control_upgrading`, `control_upgrade_step` and `control_upgraded` in the service log step by step, each with `tables` naming the set of tables upgraded (the control plane, remote authorization, local accounts and the external login each have a format of their own); `server init` reports one line per set in the terminal, with the format it was upgraded to, and under it one line per step with what the step counted. When a set fails half-way (`control_upgrade_failed` in the log), the new version goes on upgrading at its next start, while the old version refuses a set already upgraded: either fix the cause and start the new version again, or restore the snapshot. On a large database the upgrade takes a while: `/ready` answers 503 throughout, so the startup and liveness probes' limits have to cover it, or the upgrading process is killed, the step rolled back as a whole, and started over after the restart; alternatively, upgrade with `server init` first, then start the service. Another process waits 30 seconds for the lock, exits and is started again by its process manager; leave room for it in the maintenance window.

When mounting, mind the permissions: saveslot refuses a key file that is open to "others". The secret volume of Kubernetes defaults to 0644 and is refused, so set `defaultMode` to 0440 (and configure `fsGroup` when the user inside the container cannot read it); Docker secrets follow the permissions of that file on the host, so set it to 0600 or 0640 on the host.

**Point health checks at `/ready`.** The load balancer's health check and the container's readiness probe both ask `GET /ready` (no token needed): it answers 200 when the process is ready, and 503 while it is starting, stopping or has failed. The image's own health check already points at it. `/health` answers 200 in every state and reports the state only in its body, so it is not meant for a load balancer.

**Give stopping enough time.** After a stop signal, saveslot first serves as usual for `SAVESLOT_SHUTDOWN_DRAIN` seconds (10 by default), so that the load balancer takes it out; then it waits for the requests in progress to finish, for at most `SAVESLOT_SHUTDOWN_TIMEOUT` seconds (30 by default); last, it takes at most 10 seconds to close the tenants and release the lock. The container's termination grace period should be no shorter than the sum of the three: Kubernetes defaults `terminationGracePeriodSeconds` to 30 seconds, so with the defaults set it to 50 or more; `docker stop` waits only 10 seconds by default, so lengthen it with compose's `stop_grace_period` (already set in [`deploy/compose.yaml`](../../deploy/compose.yaml)). When the grace period runs out the process is killed, and the read records not yet written are lost with it.

**A short break of the control database is reconnected by the server itself.** When a managed PostgreSQL switches over or restarts, the control database's connection breaks for a few seconds. saveslot does not exit then: it cuts the tenant connections it has open and stops taking new requests (`/ready` answers 503, `/health` reports `starting` with reason `control_database_lost`, requests get a retryable 503), the requests that were writing get a retryable error for the client to retry, and it reconnects, for 30 seconds at most. Once connected, and sure that no other session held the control database alone meanwhile (someone running `server restore`, for example), it serves on, with a `control_database_reconnected` line in the log. Not back within 30 seconds, or with someone having held it alone, it exits with code 7 as before (`control_database_given_up` in the log, with why), and the process manager must then start it again at once.

**Several processes, and rolling updates.** Several server processes can run on one control database at once, behind a load balancer, any process serving any user's requests. Updates can roll: start a process of the new version, wait for its `/ready` to answer 200, then stop an old one (its three steps of stopping let the load balancer take it out first), one at a time. When a new process starts while another holds the "server is running" lock alone (`server restore`, the control database's upgrade, or another process starting), it waits for at most 30 seconds, and exits with code 7 if that is not enough, for the process manager to start it again.

**These two changes need every process stopped, not a rolling update:**

- Moving to a version that changes the control database's format ("Upgrading to a version that changes the control database's format stops every process" above). While another process runs, a process of the new version finding the control database of the older format refuses to start (exit code 5) and changes nothing.
- Changing any of the settings every process must share (above). While another process runs, a process with the new settings refuses to start (exit code 5).

For both: stop every process, start one, wait for it to be up, then start the others.

**Make sure the database has enough connections.** Each open tenant takes one database connection. One active tenant takes one in each process that has served its requests: served by three processes, it takes three, so the connections grow with the number of processes. A process has at most `SAVESLOT_TENANT_CONNECTIONS` open at once (50 by default), and a tenant idle for `SAVESLOT_TENANT_IDLE` seconds (300 by default) is closed. When the limit is reached, the tenant idle for longest is closed first; with none idle, a request waits a little, and one that gets no place is answered "busy for now, retry shortly". Each process also uses 6 connections the limit does not count: one to the control database, two for creating a tenant (making its database, then the new database itself), one for dropping a database, and two for finishing: when an import broke off midway, the next use of that tenant tidies it up on one more connection to the control database and one to the tenant's database, one tenant at a time in a process. Tenants are created, and databases dropped, one at a time in a process: when many people sign in for the first time at once they wait their turn, and one who waits too long is asked to sign in again a moment later. Each import in progress uses 3 more (the old and the new tenant database, and one connection to the control database by which the other processes know the tenant is being imported into). So it must hold that:

`SAVESLOT_TENANT_CONNECTIONS × processes + 6 × processes + imports at the same time × 3 ≤ connections available`

The connections available are PostgreSQL's `max_connections` less `superuser_reserved_connections`, `reserved_connections` and what you use for operations yourself. The default `max_connections` is 100, enough for one process with the defaults; with many users, raise `max_connections` before raising the limit.

## 3. Initialization and accounts

```
$ saveslot server init --user alice
```

It creates the tables of the control database, generates the handle signing key, and creates the first account and its data. The password is read from the terminal (not echoed, entered twice); when there is no terminal, use `--password-file <path>`, which takes the first line of the file; the file must be a regular file with no permissions for others at all (for example `chmod 600`). A password is not accepted as a command-line argument: arguments end up in the shell history and the process list. Running it again is safe: steps already done are not done again.

Accounts are managed by you with commands, and saveslot does not open registration:

| To do what | Command |
|---|---|
| Add an account (this also creates a separate set of data for it) | `saveslot server user add <name>` |
| List accounts: name, status, tenant ID (used when restoring a tenant in section 5) | `saveslot server user list` |
| Disable an account: while it is disabled, its login and all the connections it issued to agents cannot be used; the data is untouched, and nothing is revoked | `saveslot server user disable <name>` |
| Enable it again: login and connections are restored as they were | `saveslot server user enable <name>` |
| Change the password: its existing logins and user sessions are invalidated immediately; the connections it issued to agents are not affected | `saveslot server user passwd <name>` |

## 4. Connecting agents and the command line

A person logs in on their own computer with `saveslot login --profile <name> --server <public address>`, which registers this server as a profile; the commands after that are the same as in local mode, with `--profile <name>` added to point at this server (chapter 11, section 5, "Getting started in server mode"). An agent's host goes through remote MCP, at the address `<public address>/mcp`, and authorization goes through OAuth (chapter 11, section 2, "Connecting in server mode").

## 5. Backup and restore

- **What to back up together**: the control database, and all the tenant databases. The control database holds the deletion register and the high-water marks: when an older tenant database is restored, the restore procedure must use them to delete again what was deleted after the backup (chapter 11, section 6, "Why you must go through the restore procedure after a restore"). This version cannot yet do this step: when the deletion register has an entry for a tenant, `server restore` refuses to restore that tenant and changes nothing (exit code 5).
- **Restoring one tenant**: first stop the server; put back from the backup only this tenant's database, and **do not put back the control database**; run `saveslot server restore --tenant <tenant>` (with local accounts you can write `--user <account name>` instead, without looking up the tenant ID first); then start the server. While the server is running this command does nothing. If a database was swapped without going through this command, by design saveslot notices when it opens it, refuses to serve, and prompts you to run this command. In 0.2.0 it notices only a log whose end is below the high-water mark, and the high-water mark is advanced only when the tenant is closed; when it notices, the requests to this tenant are answered `internal`, and the answer does not mention this command.
- **The control database is lost too**: it can only be put back from backup together with the tenant databases; this is disaster recovery: the changes to the deletion register, accounts and credentials since the backup are lost with it, and the restore procedure cannot make them up. So the control database should be backed up more often and stored more safely than the tenant databases.

## 6. Watching usage: call records

To know which tenant was used how many times today, by which client, and how many writes really took effect, turn on the call records: add `SAVESLOT_CALL_RECORDS=on` to the configuration (off by default). From then on, at the end of each call, the server writes one more line of JSON on the standard output, carrying `"record": "call"`; the existing line per request stays as it is, without that field, and the field tells the two kinds apart. saveslot sends it nowhere: your existing log collection (systemd's journal, a container's log driver) takes it. The fields are in [spec 02 §9 "Call records"](../spec/02-architecture.md).

- **One per call**: one per request on `/v1`, one per tool call on `/mcp`. Requests that did not pass authentication have none. Every `/v1` answer to a request that passed authentication, on a path that is an existing route, carries the `Saveslot-Call` header (a 401, the 503 while the service is not ready yet, and an unknown path do not), whose value is that record's `call`: when a user reports a problem, ask them for this value and you find the matching record.
- **Deduplicating**: a record collected twice has the same `call`. A write sent several times has as many records: one with `effect: "appended"`, the others `replayed`, with the same `tenant`, `restores` and `seq`.
- **Counting the writes that took effect**: take the records with `effect` `appended` or `replayed` and `status` `saved`, deduplicate them by (`tenant`, `restores`, `seq`), and count. Counting `replayed` is deliberate: when the process exits after the commit and before the record is written, the first record is lost, and the `replayed` one the retry got makes up for it.
- **It is an observation, not a ledger**: when your log collection stops reading, records waiting past the bound are dropped and the calls do not wait for them; how many were dropped is reported once a minute on the standard error (`call_record_failed`). For an exact count, the tenant's own log is the authority.
- **It holds no content, but it is data about people**: a series of records is one person's activity under a fixed identifier. You decide how long to keep it; when a tenant is deleted, its ID stays in the records already collected.

## 7. Upgrading from 0.1.0 to 0.2.0

Put 0.2.0 in place as section 2 says, "Update by stopping first, then starting". With [`deploy/compose.yaml`](../../deploy/compose.yaml), set `SAVESLOT_VERSION=0.2.0` (unset, it uses the default version the file names). What a deployment does and should know:

- **Tenant data is not migrated; the control database is upgraded once.** The storage format of the tenant databases and the format of the authorization data are unchanged: 0.2.0 opens 0.1.0's tenant databases as they are. The control database's format goes from 1 to 2, so the upgrade stops every process: stop the service, take a snapshot of the control database, then start 0.2.0, whose `server start` (or `server init`) upgrades it before serving (section 2, "Upgrading to a version that changes the control database's format stops every process"). Going back to 0.1.0 afterwards means restoring that snapshot. From 0.2.0, local mode also backs its data up next to the home before it upgrades a storage format in place; the local storage format is unchanged this time, so that does not happen.
- **Settings every process must share** are recorded, as hashes, in the control database at start, and a change is logged as `config_fingerprint_changed` (section 2). The local accounts' login form keys are now derived from the handle key file, so a login page opened before the upgrade is refused once and has to be loaded again.
- **Database connections now have a limit; this is the main reason to upgrade.** 0.1.0 does not limit how many tenants a process has open at once: each open tenant holds a database connection and is closed only after 5 minutes idle, so the more users active within a few minutes, the more connections, until PostgreSQL's `max_connections` runs out and further requests fail with an internal error. 0.2.0 opens at most `SAVESLOT_TENANT_CONNECTIONS` tenants per process (default 50), closes one after `SAVESLOT_TENANT_IDLE` seconds idle (default 300), and when full answers "busy for now, try again shortly". Before upgrading, check the budget in section 2, "Make sure the database has enough connections": each process takes the limit + 4 connections, and each import in progress 2 more.
- **Readiness and shutdown.** `GET /ready` is new: point the load balancer's and the container's health checks at it. Shutdown takes three steps, which the container's termination grace period must cover (section 2, "Point health checks at `/ready`" and "Give stopping enough time").
- **Call records**: new, off by default; set `SAVESLOT_CALL_RECORDS=on` to see usage (section 6).
- **Dynamic client registration**: new, on by default, so hosts such as Cursor can connect through authorization; set `SAVESLOT_OAUTH_DCR=off` if you do not want it (section 2). No new tables, and the format of the authorization data is unchanged.
- **Paging positions.** A position `query` gives for its next page now also carries the first page's `total`. 0.2.0 takes a position 0.1.0 gave, and counts `total` again on the later pages; 0.1.0 does not take a position 0.2.0 gave, refuses it as malformed, and the caller reads again from the first page. A position for `history`'s `as_of`, or for `changes` with an `until`, may also carry the log position at the first page in 0.2.0, which 0.1.0 refuses the same way. These happen only when going back to 0.1.0. Also, from 0.2.0 a paging position expires once a deletion is confirmed or cancelled in the tenant after its first page (`handle_expired`, reason `deletion_changed`), and the caller reads again from the first page; this version offers no deletion, so it does not happen yet.

## 8. Upgrading from 0.2.x to 0.3.0

Do as section 2's "Upgrading to a version that changes the control database's format stops every process" says: stop the service, take a snapshot of the control database, then start 0.3.0. What the deployer does and should know:

- **The control database is upgraded once, and the command line signs in again once.** 0.3.0 records which web login each command-line sign-in came from, so as to end it when that login signs out. Command-line sign-ins without this record all end at the upgrade: each user is asked to `saveslot login` again the next time they use `saveslot`. The `control_upgrade_step` of this step in the service log gives how many ended; upgraded with `server init`, so does that step's line in the terminal.
- **Automation that runs on a command-line sign-in stops.** Scripts and scheduled jobs using a sign-in from `saveslot login` sign in again after the upgrade; with a connection token from `saveslot connect` instead, changes like this do not affect them.
- **Applications already connected are not affected.** Connections that ChatGPT, Claude, connectors and others got through authorization keep working.
- **Signing out on the web also ends the command-line sign-ins issued from that login.** Only those of that one web login; other logins and connections are untouched. Once the web login has expired (it is valid only for a while) it can no longer void them: then end the command-line sign-in with `saveslot logout`, or change the password to end every session.
- **An authorization page left open is submitted again**: the upgrade clears the authorization codes, device codes and form tokens not yet used.

## 9. Upgrading to 0.4.0: the tenant databases' storage format goes up once

0.4.0 changes the control database's format, so do as section 2's "Upgrading to a version that changes the control database's format stops every process" says. It also takes the tenant databases' storage format from 5 to 6. What the deployer needs to know:

- **Take a snapshot of each tenant database before upgrading** (or use the database's own dump). After the upgrade 0.3 cannot open a database of format 6: going back to 0.3 is only by putting back the snapshot taken before, and everything written after the upgrade is lost with it.
- **Each tenant is upgraded the first time it is opened.** The first time the new version uses a tenant, it upgrades that tenant's database to format 6 under the tenant's lock; the service log records `upgrading`, `upgrade_step` and `upgraded` step by step, with the tenant's database name. The step reads the tenant's log twice and writes it once: the log's tables are written another way (checksums stored as bytes), and it checks event by event that nothing the log says changed. A large tenant takes a few minutes, and its requests wait meanwhile; clients' request timeouts have to cover that time, or they retry after a timeout.
- **0.4.0 stops everything to upgrade, so after the upgrade nothing takes twice the space.** The old log tables are dropped in the same step, and after the upgrade each tenant database holds only the copy in the new layout. During the upgrade there has to be room: leave room for each tenant database at the ratio of "Space" in spec 02 §8 (about three times the database again), since the old tables are still there until the new ones are written and committed.
- **When a tenant's upgrade fails**: the service log records `upgrade_failed` with the step that failed; when the check did not pass, also the kind of mismatch and its `seq`. The tenant stays at format 5, its data unaffected, and its requests get an internal error. The server does not run the step for that tenant again until a back-off has passed (a minute at first, doubling while it keeps failing, an hour at most); meanwhile its requests get the same error, and the log has one `upgrade_failed` line per back-off, with `backoff: true` and `next_at`, the time of the next try. A restart of the server tries again at once. The drop of the old tables waits for their lock at most 5 seconds; when it cannot have it (another session has an old table open, say) that too is a failure, with SQLSTATE `55P03`, and the step runs again once the back-off has passed. A defect of the new version waits for the release that fixes it; too little disk is fixed by adding space, and the step then finishes by itself.
- **A full disk while writing the WAL**: the whole PostgreSQL instance restarts, and a tenant being upgraded may leave the new tables' data files in the server's data directory, which saveslot can neither recognize nor delete. Reclaiming them is up to you: rebuild the tenant from its log into a new database, or use the database's own dump and restore. So leave enough room before upgrading.

Specification: [`../spec/02-architecture.md`](../spec/02-architecture.md) §8 "Format versions, export, import and restore", "The upgrade mechanism".
