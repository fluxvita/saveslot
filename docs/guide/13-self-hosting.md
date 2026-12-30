# 13 · Self-hosting

English · [简体中文](../zh-CN/guide/13-self-hosting.md)

This chapter is for people who run SaveSlot server mode on their own servers: what to prepare, how to start it, how to create accounts, how agents connect, and what to watch for in backup and restore. Self-hosting and our cloud service are the same code and the same set of configuration items; the differences are in chapter 11, section 1.

Specification: [`../spec/02-architecture.md`](../spec/02-architecture.md) §9 "Tenants and hosting" (including "Prerequisites for self-hosting"); the commands and the configuration are in [`../spec/06-cli.md`](../spec/06-cli.md) §4.1 "Operations commands for self-hosted servers" and "Server mode configuration".

## 1. What to prepare

| What | Description |
|---|---|
| SaveSlot | `npm install -g @fluxvita/saveslot`, or pull the container image `ghcr.io/fluxvita/saveslot:<version>` (linux/amd64 and linux/arm64, published with the npm packages for every version). The image starts as `saveslot server start`, listens on `0.0.0.0:8080` inside the container, and holds no key or password; [`deploy/compose.yaml`](../../deploy/compose.yaml) is an example of it running with PostgreSQL on one host (it uses the latest release; set `SAVESLOT_VERSION` to use another). To build the image yourself, use [`deploy/build-image.sh`](../../deploy/build-image.sh) |
| PostgreSQL 18 | One database per user, plus one control database (it stores accounts, credentials, the tenant catalog and the deletion register). Both can be on the same instance |
| A database role | See below |
| A public address | The HTTPS address that agents and the command line connect to, for example `https://saveslot.example.com`. TLS is handled by the reverse proxy in front of it; the SaveSlot process itself listens on plain HTTP |
| Outbound connections that can reach the public internet directly | Remote authorization has to fetch the client's document (for example ChatGPT's) from the client's own domain, and SaveSlot connects only to public addresses. Outbound traffic must not go through a proxy that resolves domain names to reserved addresses such as `198.18.x.x` (fake-IP mode); otherwise every such request is rejected |
| A place to keep keys | The handle signing key is a file that you look after; put it where only the user running SaveSlot can read it, or mount it in as a container secret |
| Backup | The control database and all tenant databases must be backed up together (section 5) |

### What privileges the database role needs

SaveSlot does not need a superuser. The role it uses must:

- Own the control database: `saveslot server init` creates tables in it.
- Have `CREATEDB` and be able to connect to the maintenance database (by default `postgres`): for every user created, SaveSlot creates one database on the instance, and that database is owned by it.

```sql
CREATE ROLE saveslot LOGIN CREATEDB PASSWORD '…';
CREATE DATABASE saveslot_control OWNER saveslot;
```

So some managed PostgreSQL services (database services from cloud vendors) cannot be used: ones that give you a single database and no `CREATEDB` are not supported in the first version.

**Artifacts are kept apart by a role of their own, when there is one.** Each user's database also holds a schema of application-layer data, `saveslot_app`, where Artifacts are kept. Restricted SQL cannot name it in any case: that is the first layer. For a second layer, a role of its own owns the schema, and SaveSlot's role is a member of that role without inheriting its privileges, taking them only within a transaction that uses this data. To have it, let SaveSlot make the role by giving its role `CREATEROLE`, or make the role in advance as a role that may (on PostgreSQL 16 and later, one with `ADMIN` on the new role, such as the one that makes it):

```sql
CREATE ROLE saveslot_app NOLOGIN;
GRANT saveslot_app TO saveslot WITH INHERIT FALSE, SET TRUE;
```

The role's name is `SAVESLOT_APP_ROLE`, `saveslot_app` by default. Roles belong to the server, so two deployments on one server name two roles. With neither, SaveSlot runs with the first layer only. Which layer a user's database has is decided when its schema is made, and again at each opening, and the service log records it (`app_storage_layer`): a database made with the first layer is moved to the second at an opening once the role is there, and the log says so; a move that cannot be made then (another process's read holding a table for more than two seconds) is tried again at the next opening, and the database keeps working with the first layer meanwhile.

The second layer holds only while SaveSlot's role cannot reach the schema on its own. A role that is a member of `pg_read_all_data` or `pg_write_all_data`, a superuser, or a member of the role through a grant that inherits has the first layer only, and the log says why. Keep the role and its grant once databases are made with it or moved to it: when it is dropped, its grant revoked, or `SAVESLOT_APP_ROLE` changed, those databases go on serving everything else, but their Artifacts answer `unavailable` until the role is back, and the log says so (`app_storage_unavailable`). Backups of such databases need a role that can read that schema (section 5).

**Restricted SQL can have a read role of its own too.** The queries Agents write for `sql` pass an allowlist first: they cannot write, and cannot name SaveSlot's own tables. With this role, they also run as it, and it can read only your tables and the derived ones, so should the allowlist ever miss something, internal tables such as the log still cannot be read directly. It is a hardening, not a boundary. With `CREATEROLE`, SaveSlot makes it; otherwise make it in advance:

```sql
CREATE ROLE saveslot_sql NOLOGIN;
GRANT saveslot_sql TO saveslot WITH INHERIT FALSE, SET TRUE;
```

The role's name is `SAVESLOT_SQL_ROLE`, `saveslot_sql` by default; two deployments on one server name two, and it cannot be the one of `SAVESLOT_APP_ROLE`. SaveSlot grants it the tables when it opens each user's database; you need not. Without the role everything works as before, and the queries run as SaveSlot's own role.

The service log (standard error of `server start`) says whether it is used; `saveslot doctor` checks local mode only and does not report it. After each start, the first opening of a user's database writes one `restricted_sql_role`: with `enabled` `1` the role is used; with `0` there is a reason, `why`: `no_role`, there is no such role or it is not granted to SaveSlot's role; `role_attributes`, the role can log in, has another attribute, or belongs to another role; `reads_more`, someone granted it the log, which it is not to read; `error`, the check or the grant failed. If it is not used, make the role and grant it as above, then restart the server. A `restricted_sql_role_missing` in the log says that some table is not granted to it yet: those queries are answered as usual, and the next opening of that database grants it. With `why` `no_role` instead, the role was dropped or taken from SaveSlot's role while the server ran: grant it again.

**A superuser can also take some of PostgreSQL's functions from this role. This is optional, and SaveSlot does not do it**: the functions belong to the superuser, and for any other role the statements only warn and change nothing. Every role may call them by default: those that execute a text given to them, which could get past this role, and advisory locks and `pg_notify`, which reach other sessions. As a superuser, with SaveSlot's own role in place of `saveslot`, in each user's database:

```sql
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT oid FROM pg_proc
    WHERE pronamespace = 'pg_catalog'::regnamespace
      AND (proname ~ '_to_xml(schema|_and_xmlschema)?$' OR proname ~ '^pg_(try_)?advisory_'
        OR proname IN ('ts_stat', 'ts_rewrite', 'pg_notify'))
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO saveslot', f);
  END LOOP;
END $$;
```

What it affects:

- **That database only.** SaveSlot makes a new user's database without it, so run it there as well, and again after a restore: restored by a role that is no superuser, the dump's statements for it only warn and change nothing.
- **Every other role that connects to that database** and is no superuser: a monitoring or reporting tool that calls one of these functions there is refused until you grant it.
- **SaveSlot goes on as before**: it is granted them, and restricted SQL allows none of them.
- **Do not take back every function of `pg_catalog`.** The operators are functions too, and SaveSlot would stop working.

**Plaintext left behind after a deletion needs two more grants and one setting.** After a privacy deletion comes due, SaveSlot has to make sure the deleted plaintext cannot be found in the database files either. SaveSlot makes the users' databases itself, so cleaning the tables, indexes and statistics in them needs no further grant; cleaning the instance's write-ahead log needs two more grants for this role, and the instance must also turn off reuse of write-ahead log segments:

```sql
GRANT pg_checkpoint TO saveslot;
-- In the maintenance database (the one SAVESLOT_CELL_DATABASE_URL names, postgres by default):
-- saveslot switches the log segment there for every user's database. It must reach the same
-- PostgreSQL server as the users' databases: not through a pooler that routes databases apart.
GRANT EXECUTE ON FUNCTION pg_switch_wal() TO saveslot;
-- Run as a superuser (or write it into postgresql.conf directly), then reload the configuration:
ALTER SYSTEM SET wal_recycle = off;
SELECT pg_reload_conf();
```

If any one of them is missing, SaveSlot cleans the user's own database only: the erased text stays in the instance's write-ahead log until the instance reclaims and overwrites it, or until the next cleanup once you have supplied the grants; the instance's log archives, standbys and backups may keep it longer. The service log records `residue_cleanup_not_done` with which item is missing (`missing`) and what is left (`left`), and never reports the cleanup as done. Each is given once for the instance the users' databases are on. `saveslot server start` checks them once on the maintenance database, and logs `residue_cleanup_unavailable` with which are missing; it starts all the same. Managed PostgreSQL (database services from cloud vendors) mostly cannot give these grants, in which case only the user's own database is cleaned; rebuilding this user's database in the same instance ([decision record](../zh-CN/process/decisions/residue-cleanup-managed-postgres.md)) is another approach, which SaveSlot does not offer yet. These steps act on the whole instance: switching log segments and checkpoints affect other databases on the same instance.

**Where a user's database belongs to another role** (one restored from elsewhere, or made by hand), `GRANT pg_maintain TO saveslot;` is needed too; without it not even that database can be cleaned, and `missing` lists `pg_maintain`.

**Rewriting tables needs free space, for the write-ahead log too.** The cleanup rewrites each table a deletion touched once: a new file of the table's size, and up to twice that in the instance's write-ahead log, kept until the next checkpoint. **Where the log is on the same disk and fills it, the whole instance stops, for every user, and it may not start again before you make room.** In a measurement with 240 MB free, three tables of 58 MB rewritten one after the other stopped it.

- With a grant missing, SaveSlot rewrites at most 64 MB before a checkpoint passes. Keep disk free for the write-ahead log to grow to `max_wal_size` (PostgreSQL may go somewhat past it, and far past it while log archiving or a replication slot lags behind, as managed servers often have), and 200 MB more: one part for the new file, two for the log. With PostgreSQL's default `max_wal_size` of 1 GB that is about 1.2 GB for the log and the cleanup together, less what `pg_wal` takes already. How large the log is in ordinary use is not enough to go by: after a rewrite the next checkpoint takes longer, and everything written meanwhile, by anybody, stays in the log until it is done. On a server written to a lot, 200 MB alone can fill the disk and stop it. More tables wait for the next checkpoint (`checkpoint_awaited` in the service log), and a user whose tables are larger is not cleaned by itself (`rewrite_too_large`, with the size). To let it, make sure of three times the size in free space besides that same room for the log, then set `SAVESLOT_RESIDUE_REWRITE_LIMIT_MB` to at least the size and restart. `0` turns this rewriting off. Several server processes each count for themselves: keep another 200 MB free for each process more.
- With every grant there, nothing is bounded: keep free the size of the largest table with its indexes, and for the log up to `max_wal_size`, more while log archiving or a replication slot lags behind.
- A request that uses the table being rewritten waits until it is written.
- When the disk is full (`disk_full`) or the connection ends during a rewrite (`rewrite_cut_off`), this process rewrites nothing on that instance for 24 hours. Once there is room, restarting the server tries at once.

**In-place cleanup waits until nothing can still see the erased rows.** Before each rewrite it waits until whatever can still see the erased rows is gone: another session's snapshot or transaction, a prepared transaction, a replication slot. It reads three system views, `pg_stat_activity`, `pg_prepared_xacts` and `pg_replication_slots`, which are open to every role by default and need no further grant (`pg_read_all_stats` is not needed); do not revoke `SELECT` on them, or the cleanup never completes. Each wait lasts at most a minute; when it runs out, this run does not count and is tried again later, and `saveslot doctor` and `saveslot status` have a line reminding of it. These keep it waiting for good:

- Transactions that do not end for a long time: of this database, and of any database once they have written something; prepared transactions neither committed nor rolled back (they stay in `pg_prepared_xacts`), whichever database they are in.
- A logical replication slot on the instance (for change data capture, say): while its consumer lags behind, the cleanup of every database waits for it, whichever database the slot is of. Drop slots that are not used.
- **A high-availability standby**: when a standby is connected to the primary through a physical replication slot and runs with `hot_standby_feedback`, the slot's `xmin` follows the oldest query on the standby, and a long query there keeps the primary's cleanup waiting. The cleanup does not leave that slot out: a query on the standby can still see those rows, and a rewrite then would copy them into the new file as they are. The remedy is to keep queries on the standby from running long: set `statement_timeout` and `idle_in_transaction_session_timeout` on it, and run long queries elsewhere; or turn the standby's `hot_standby_feedback` off, at the cost of its queries possibly being cancelled when they conflict with the primary's cleanup. With a managed service, whether these settings can be changed is up to the provider.

> Besides the check at start, the grants are checked each time a user's database is opened: missing then, only that database is cleaned and not the write-ahead log, said in the service log (`purge_permission`), and the whole cleanup is not done until that database is opened the next time ([`../spec/02-architecture.md`](../spec/02-architecture.md) §7 "Physical erasure on time"). Once you have supplied them, restart the server. `saveslot doctor` checks local mode only and does not report this item.

## 2. Configuration

Server mode reads only environment variables; it does not read the `config.toml` of local mode.

| Variable | Content | Example |
|---|---|---|
| `SAVESLOT_CONTROL_DATABASE_URL` | The control database | `postgres://saveslot@db:5432/saveslot_control` |
| `SAVESLOT_CELL_DATABASE_URL` | The instance that holds the tenant databases; the database name is the maintenance database | `postgres://saveslot@db:5432/postgres` |
| `SAVESLOT_PUBLIC_URL` | The public address: `https://`, with no path and no trailing `/` (`http://` is allowed only for a trial run on the local machine where the host is a loopback address) | `https://saveslot.example.com` |
| `SAVESLOT_HANDLE_KEY_FILE` | The file of the handle signing key: `server init` generates it, and after that SaveSlot only reads it and never writes it | `/run/secrets/saveslot-handle-key` |
| `SAVESLOT_LISTEN` | The listen address, default `127.0.0.1:8080` | `0.0.0.0:8080` (inside a container) |
| `SAVESLOT_TRUSTED_PROXIES` | The addresses or ranges of your reverse proxy, comma-separated | `127.0.0.1`; `10.0.8.0/24` |
| `SAVESLOT_ALLOWED_ORIGINS` | The web origins that may call the HTTP interface directly from a browser, comma-separated; the default is empty, which allows no web page to make cross-origin calls (`/mcp` never allows them) | `https://console.example.com` |
| `SAVESLOT_WEB` | Optional: `on` serves the web viewer on a host of its own (below); default `off` | `on` |
| `SAVESLOT_WEB_ORIGIN` | The web viewer's address, required when `SAVESLOT_WEB=on`: `https://` and a host other than that of `SAVESLOT_PUBLIC_URL`, no path | `https://view.saveslot.example.com` |
| `SAVESLOT_ARTIFACT_URL` | Optional: where an Artifact is viewed, with `{id}` for its ID, when you show Artifacts in a front end of your own; by default the web viewer's address when it is on | `https://app.example.com/artifacts/{id}` |
| `SAVESLOT_VIEWER_URL` | Optional: the base of the pages a write's receipt links to (a slot, a table, a record), when a front end of your own serves the web viewer's page addresses (`/slots/…`) under it; by default the web viewer's address when it is on, and no links when it is off | `https://app.example.com/view` |
| `SAVESLOT_TRUST_VERIFIED_EMAIL` | Optional, for external login only: `on` trusts the addresses the platform marks as verified, which lets users share an Artifact with named people by email address. Before turning it on, make sure the platform marks an address only after verifying it itself | `on` |
| `SAVESLOT_VERIFY_EMAIL_URL` | Optional: where to verify an email address, given to someone without a verified one who opens a shared link | `https://account.example.com/verify-email` |
| `SAVESLOT_WEB_HELP_URL` | Optional: a help page the web viewer links to | `https://saveslot.example.com/help` |
| `SAVESLOT_WEB_HOME_URL` | Optional home page for the viewer brand. Omit it to open the Slot list instead | `https://saveslot.example.com/` |
| `SAVESLOT_HOST_RETURN_URL` | Optional, for a front end of your own: the page that confirms an operation started there links back to this address. Omit it for no link | `https://app.example.com/agents` |
| `SAVESLOT_RECENT_LOGIN_SECONDS` | Optional, for a front end of your own: for this many seconds after a person signs in, it may connect up to 3 new agents without a confirmation, with the default scopes and listed slots only. `0` to have every one confirmed; at most 3600 | `600` (default) |
| `SAVESLOT_SETUP_URL` | Optional: the page you wrote on connecting an agent to your deployment. When set, an agent that only has the MCP address finds it in the OAuth metadata, and one that guessed its way to the HTTP API finds it in the 401 and no-such-route messages | `https://saveslot.example.com/setup` |
| `SAVESLOT_HSTS` | Optional: makes browsers keep to https for your domain from then on. Write `max-age=<seconds>`, with `includeSubDomains` if wanted. When set, every answer carries `Strict-Transport-Security`; when not set, none does. Set it only when the whole domain is served over https (spec 06 §4.1) | `max-age=31536000; includeSubDomains` |
| `SAVESLOT_KNOWN_APPS` | Optional: a JSON file listing apps by name, icon and hosts. The authorization page shows such an app by its listed name and icon instead of the name it reports, when the request comes from one of its hosts; an entry can also name the company that runs the app and carry a notice per language (what it gets, for what, how to withdraw, with at most one `https` link to a privacy policy), both shown on the page (spec 06 §4.1 has the format) | `/etc/saveslot/known-apps.json` |

**By default SaveSlot listens only on the local loopback address.** It speaks only plain HTTP: if it listened on all network interfaces by default, anyone following the documentation to start an instance with no firewall could capture tokens in plaintext from the network. When the reverse proxy and SaveSlot are on the same machine, the loopback address is exactly enough. When running in a container, the reverse proxy is outside the container: write `SAVESLOT_LISTEN` explicitly as `0.0.0.0:8080`, and then hand only this port to the reverse proxy (for example, map it only to `127.0.0.1` of the host).

**In a production deployment, do not put origins such as `http://localhost` in `SAVESLOT_ALLOWED_ORIGINS`.** If you do, any web page under development on the local machine can call the interface across origins (although a token is still required).

**Turning on the web viewer.** This needs a SaveSlot release that carries the viewer's files; one that does not refuses to start with `SAVESLOT_WEB=on` (exit code 5, saying so). The web viewer is served by the same processes, on a host of its own: with `SAVESLOT_WEB=on`, a request is told apart by the `Host` it names, `SAVESLOT_PUBLIC_URL`'s host for the service and `SAVESLOT_WEB_ORIGIN`'s for the viewer, and a request naming neither is answered 421 (`/health` and `/ready` answer whatever the host). To turn it on:

- Give the viewer a host name of its own, such as `view.saveslot.example.com` beside `saveslot.example.com`, with a DNS record pointing at the same load balancer or reverse proxy as the service's.
- Cover it with a certificate: one of its own, or one whose names include it.
- Route both host names to the same SaveSlot processes, and pass `Host` on as the browser sent it. SaveSlot reads the `Host` header only, never `X-Forwarded-Host`, so a proxy that rewrites `Host` to an internal name sends every request to the 421.
- Set `SAVESLOT_WEB=on` and `SAVESLOT_WEB_ORIGIN` in every process, run `server init` once with them (it makes the viewer's tables), then start every process again: both are settings every process must share.

With it off, nothing of this applies: `Host` is not looked at, and `/web/…` does not exist.

**Where the links in receipts point.** A write's receipt links to the record, table or slot it touched. With only the web viewer on, the links point to `SAVESLOT_WEB_ORIGIN`. Set `SAVESLOT_VIEWER_URL` when a front end of your own serves the same page addresses (`/slots/{slot_id}`, `/slots/{slot_id}/tables/{table_id}`, `…/rows/{id}`) under a base: the links then point there. When it and `SAVESLOT_WEB_ORIGIN` are both set and differ, the web viewer is still served on `SAVESLOT_WEB_ORIGIN`, and `saveslot open` still opens it, but the links go to `SAVESLOT_VIEWER_URL`; SaveSlot does not check that your front end serves those addresses. Changing it stops every process, as for the other settings every process must share.

**Set `SAVESLOT_TRUSTED_PROXIES` for the reverse proxy.** SaveSlot sees only the reverse proxy connecting to it; where a request really came from depends on the address the proxy writes into `X-Forwarded-For`, and SaveSlot trusts this header only when the connection comes from a proxy listed here. If it is not set, every request looks to SaveSlot as if it came from the single address of the proxy: when one person mistypes a password a few times, the login failure limit, which counts by source, blocks everyone.

When the proxy's address changes within a subnet, or there is a CDN in front of it, write ranges in the list: the subnet of the load balancer, and the egress ranges the CDN publishes. **The list must hold only your own proxies.** Any address inside the list can connect to SaveSlot directly and write `X-Forwarded-For` itself, posing as any source; so nothing else that can reach SaveSlot may be in those subnets. SaveSlot does not accept an entry such as `0.0.0.0/0` that covers every address.

**To match logs by request ID, have the proxy rewrite `X-Request-Id`.** When the connection comes from a proxy on the list and the request carries a well-formed `X-Request-Id`, SaveSlot takes it as the request's ID, writes it in the log and returns it in the answer; it cannot tell whether the proxy or the client wrote that value. CDNs and reverse proxies often pass on the `X-Request-Id` a client sent as it is, and then the value SaveSlot takes and writes in the log is the one the client chose. So to match logs by it, have one layer of the proxy chain overwrite or remove it: for example, a CDN's request header rewrite rule setting it to the CDN's own request ID; or, on your own reverse proxy, a new one written for every request, or the header removed so that SaveSlot makes one ([spec 02 §9 "Service log"](../spec/02-architecture.md)).

**Keep the list up to date with the egress ranges the CDN publishes.** A CDN's egress ranges change; when the list has not caught up, requests from a new egress are no longer skipped, and their source is taken to be that egress's address. This errs on the safe side (the source cannot be forged this way), but the users behind one egress share one allowance counted by source: failed logins and tries on the device code page are counted together.

**Dynamic client registration is on by default.** Hosts that cannot put a description under their own domain (such as Cursor) connect through it: the host first calls `/oauth/register` to register itself, then goes through authorization. Registering writes nothing to the database and is limited by source; the authorization page takes where the app returns to as its identity, and what the app asks for is ticked by default. A deployment used only within its own team, whose hosts all support client ID metadata documents, can set `SAVESLOT_OAUTH_DCR=off`; connections already authorized keep working. The client IDs it issues are signed with a key derived from the handle signing key and do not expire with time: one is accepted for as long as the key that signed it is still in the file. Some hosts (ChatGPT, for one) register once per connection and keep using that client ID, never registering again by themselves. **Removing an old key from the file is the one act that invalidates client IDs**: of those it signed, the ones never authorized, or whose grants have all ended (revoked, or the refresh token expired), are no longer accepted, and those hosts have to remove saveslot in the app and add it again; ones with a grant still in use are not affected.

Rate limiting is off by default in self-hosting. To limit by user, set `SAVESLOT_RATE_LIMIT` (requests per minute for each user); you can also set `SAVESLOT_RATE_BURST` (the most requests that can be sent in a row at one time; by default equal to the former).

**When exposed publicly, add a per-source rate limit on the reverse proxy for the endpoints under `/oauth/` and for the login page.** `SAVESLOT_RATE_LIMIT` counts per tenant and only covers requests that carry a token; these addresses can be reached without a token, so it does not cover them.

Self-hosting logs in with the built-in local accounts, and the three variables `SAVESLOT_IDENTITY_ISSUER`, `SAVESLOT_IDENTITY_LOGIN_URL` and `SAVESLOT_IDENTITY_KEYS_FILE` do not need to be set: they are for our cloud service to connect to its own account system (external login). Either all three are set or none is; if only some are set, SaveSlot refuses to start and does not quietly fall back to local accounts.

It is best to supply the password in the connection string through the PostgreSQL password file (`.pgpass`) or a container secret, rather than writing it into the variable itself.

**The handle signing key** is written by `server init` to the location that `SAVESLOT_HANDLE_KEY_FILE` points to (that directory must already exist), and after that SaveSlot only reads it, so it can be mounted read-only. The forms of the local accounts' login page are signed with a key derived from it too, so a login form one process gave is taken by another. SaveSlot does not rotate it by itself. The simplest change is to replace the whole file at once and restart, at the cost that the paging handles, deletion confirmations and login forms not yet submitted that were given before the change become invalid; callers only need to fetch them again.

To keep what was already given valid, change it in two steps. Which keys the file holds is one of the settings every process must share (see "Settings every process must share" below), so each step stops every process and starts them again:
1. Add a new key to the file and point `current` at it, keeping the old one. What is signed from then on uses the new key, and what was signed before the first step still verifies.
2. After an hour (a paging handle's validity; a login form's is only 30 minutes), remove the old one. Before removing it, think of the dynamically registered hosts: client IDs the old key signed whose grants have ended become invalid with it (see "Dynamic client registration is on by default" above). If there is no hurry to remove it, keep it; keeping it does not affect what is newly signed.

**Settings every process must share.** These must be the same in every process: `SAVESLOT_TRUSTED_PROXIES`, `SAVESLOT_PUBLIC_URL`, `SAVESLOT_ALLOWED_ORIGINS`, `SAVESLOT_APP_ROLE`, `SAVESLOT_SQL_ROLE`, `SAVESLOT_WEB` and `SAVESLOT_WEB_ORIGIN`, `SAVESLOT_API_ALIASES`, `SAVESLOT_ARTIFACT_URL`, `SAVESLOT_VIEWER_URL`, `SAVESLOT_TRUST_VERIFIED_EMAIL`, `SAVESLOT_VERIFY_EMAIL_URL`, `SAVESLOT_WEB_HELP_URL`, `SAVESLOT_WEB_HOME_URL`, `SAVESLOT_HOST_RETURN_URL`, `SAVESLOT_RECENT_LOGIN_SECONDS`, `SAVESLOT_TENANT_DELETION_GRACE`, the login (the external login's issuer, login address and public keys), which keys the handle signing key file holds, and which PostgreSQL server holds the tenants' databases. SaveSlot records their hashes in the control database and compares them at start. The server holding the tenants' databases is told apart by its system identifier; a cluster cloned from production (a physical standby, a `pg_basebackup` copy) has production's identifier, so the fingerprint cannot tell a process pointed at the clone from one pointed at production: do not point a test setup on a clone of production at production's control database. To change one of them, stop every process, then start again: the first process up holds the "server is running" lock alone, records the new ones and writes `config_fingerprint_changed` in the service log, with the names of the settings that changed only; the processes started after it are compared with it. While another process runs, a process started with different settings refuses to start (exit code 5), the error naming the settings that differ.

**Upgrading to a version that changes the control database's format stops every process.** The control database's format does not change in a rolling update: stop the service, take a snapshot of the control database, then run the new version's `server start` (or `server init`), which upgrades the control database first: `server start` writes `control_upgrading`, `control_upgrade_step` and `control_upgraded` in the service log step by step, each with `tables` naming the set of tables upgraded (the control plane, remote authorization, local accounts and the external login each have a format of their own); `server init` reports one line per set in the terminal, with the format it was upgraded to, and under it one line per step with what the step counted. When a set fails half-way (`control_upgrade_failed` in the log), the new version goes on upgrading at its next start, while the old version refuses a set already upgraded: either fix the cause and start the new version again, or restore the snapshot. On a large database the upgrade takes a while: the process listens only once it is done, so until then a probe fails to connect (it gets no 503), and the startup and liveness probes' limits have to cover it, or the upgrading process is killed, the step rolled back as a whole, and started over after the restart; alternatively, upgrade with `server init` first, then start the service. Another process waits 30 seconds for the lock, exits and is started again by its process manager; leave room for it in the maintenance window.

When mounting, mind the permissions: SaveSlot refuses a key file that is open to "others". The secret volume of Kubernetes defaults to 0644 and is refused, so set `defaultMode` to 0440 (and configure `fsGroup` when the user inside the container cannot read it); Docker secrets follow the permissions of that file on the host, so set it to 0600 or 0640 on the host.

**Point health checks at `/ready`.** The load balancer's health check and the container's readiness probe both ask `GET /ready` (no token needed): it answers 200 when the process is ready, and 503 while it is starting, stopping or has failed. The image's own health check already points at it. `/health` answers 200 in every state and reports the state only in its body, so it is not meant for a load balancer.

**Have the proxy drop its idle connections to SaveSlot first.** SaveSlot closes a connection that has been idle for 80 seconds. Set the time the reverse proxy or load balancer keeps an idle connection to SaveSlot shorter than that, 60 seconds for example: a request it sends on a connection SaveSlot is just closing fails. Do not take the default to be short enough: nginx keeps one for 60 seconds, Caddy for 2 minutes. In Caddy, set `keepalive 60s` in the `transport http` block of `reverse_proxy`.

**Have the proxy put up with a download that pauses.** An export can be downloaded from the confirmation page, and a browser may stop taking the file while it asks where to save it. SaveSlot waits 5 minutes for it; the proxy may have a shorter limit of its own: `send_timeout` of nginx is 60 seconds by default. To give people time to choose, set it to 5 minutes for the addresses under `/confirm/`; a download that was cut has to be started again.

**Give stopping enough time.** After a stop signal, SaveSlot first serves as usual for `SAVESLOT_SHUTDOWN_DRAIN` seconds (10 by default), so that the load balancer takes it out; then it waits for the requests in progress to finish, for at most `SAVESLOT_SHUTDOWN_TIMEOUT` seconds (30 by default); last, it takes at most 10 seconds to close the tenants and release the lock. The container's termination grace period should be no shorter than the sum of the three: Kubernetes defaults `terminationGracePeriodSeconds` to 30 seconds, so with the defaults set it to 50 or more; `docker stop` waits only 10 seconds by default, so lengthen it with compose's `stop_grace_period` (already set in [`deploy/compose.yaml`](../../deploy/compose.yaml)). When the grace period runs out the process is killed, and the read records not yet written are lost with it.

**A short break of the control database is reconnected by the server itself.** When a managed PostgreSQL switches over or restarts, the control database's connection breaks for a few seconds. SaveSlot does not exit then: it cuts the tenant connections it has open and stops taking new requests (`/ready` answers 503, `/health` reports `starting` with reason `control_database_lost`, requests get a retryable 503), the requests that were writing get a retryable error for the client to retry, and it reconnects, for 30 seconds at most. Once connected, and sure that no other session held the control database alone meanwhile (someone running `server restore`, for example), it serves on, with a `control_database_reconnected` line in the log. Not back within 30 seconds, or with someone having held it alone, it exits with code 7 as before (`control_database_given_up` in the log, with why), and the process manager must then start it again at once.

**Several processes, and rolling updates.** Several server processes can run on one control database at once, behind a load balancer, any process serving any user's requests. Updates can roll: start a process of the new version, wait for its `/ready` to answer 200, then stop an old one (its three steps of stopping let the load balancer take it out first), one at a time. When a new process starts while another holds the "server is running" lock alone (`server restore`, the control database's upgrade, or another process starting), it waits for at most 30 seconds, and exits with code 7 if that is not enough, for the process manager to start it again.

**These two changes need every process stopped, not a rolling update:**

- Moving to a version that changes the control database's format ("Upgrading to a version that changes the control database's format stops every process" above). While another process runs, a process of the new version finding the control database of the older format refuses to start (exit code 5) and changes nothing.
- Changing any of the settings every process must share (above). While another process runs, a process with the new settings refuses to start (exit code 5).

For both: stop every process, start one, wait for it to be up, then start the others.

**Make sure the database has enough connections.** Each open tenant takes one database connection. One active tenant takes one in each process that has served its requests: served by three processes, it takes three, so the connections grow with the number of processes. A process has at most `SAVESLOT_TENANT_CONNECTIONS` open at once (50 by default), and a tenant idle for `SAVESLOT_TENANT_IDLE` seconds (300 by default) is closed. When the limit is reached, the tenant idle for longest is closed first; with none idle, a request waits a little, and one that gets no place is answered "busy for now, retry shortly". When one user's requests read at the same moment, they may also borrow up to two read-only connections besides that one and be answered in parallel; a read-only connection idle for 60 seconds is closed. A process's read-only connections are shared by all users, at most `SAVESLOT_TENANT_READ_CONNECTIONS` (10 by default): when they are all in use, reads wait, with no error, and at 0 none are borrowed. Each process also uses 10 connections the limit does not count: one to the control database, three for creating a tenant (making its database, the new database itself, and one more to the control database that holds the tenant while it is being created, so that no other process creates or deletes it at the same time), two for deleting a whole tenant (one to the control database that holds the tenant while its deletion is carried out, and one to the tenant's database to check it is frozen or to finish a withdrawal; one deletion at a time in a process), one for dropping a database, two for finishing: when an import broke off midway, the next use of that tenant tidies it up on one more connection to the control database and one to the tenant's database, one tenant at a time in a process; and one more to the control database for confirming an invitation, one at a time in a process. Tenants are created, and databases dropped, one at a time in a process: when many people sign in for the first time at once they wait their turn, and one who waits too long is asked to sign in again a moment later. Each import in progress uses 3 more (the old and the new tenant database, and one connection to the control database by which the other processes know the tenant is being imported into). So it must hold that:

`(SAVESLOT_TENANT_CONNECTIONS + SAVESLOT_TENANT_READ_CONNECTIONS) × processes + 10 × processes + imports at the same time × 3 ≤ connections available`

The connections available are PostgreSQL's `max_connections` less `superuser_reserved_connections`, `reserved_connections` and what you use for operations yourself. The default `max_connections` is 100, enough for one process with the defaults (50 + 10 + 10 + 3 = 73); with many users, raise `max_connections` before raising the limit. Coming from 0.6, each process uses up to 10 more connections for reads: if you set `max_connections` to just what the old formula gave, raise it, or set `SAVESLOT_TENANT_READ_CONNECTIONS` to 0.

## 3. Initialization and accounts

```
$ saveslot server init --user alice
```

It creates the tables of the control database, generates the handle signing key, and creates the first account and its data. The password is read from the terminal (not echoed, entered twice); when there is no terminal, use `--password-file <path>`, which takes the first line of the file; the file must be a regular file with no permissions for others at all (for example `chmod 600`). A password is not accepted as a command-line argument: arguments end up in the shell history and the process list. Running it again is safe: steps already done are not done again.

Accounts are managed by you with commands, and SaveSlot does not open registration:

| To do what | Command |
|---|---|
| Add an account (this also creates a separate set of data for it) | `saveslot server user add <name>` |
| List accounts: name, status, tenant ID (used when restoring a tenant in section 5) | `saveslot server user list` |
| Disable an account: while it is disabled, its login and all the connections it issued to agents cannot be used; the data is untouched, and nothing is revoked | `saveslot server user disable <name>` |
| Enable it again: login and connections are restored as they were (not while the account's data is in a deletion's grace period or being deleted; in the grace period, withdraw the deletion first) | `saveslot server user enable <name>` |
| Change the password: its existing logins and user sessions are invalidated immediately; the connections it issued to agents are not affected | `saveslot server user passwd <name>` |
| Delete an account and all of its data: see the preview first | `saveslot server tenant delete --user <name> --preview` |
| Start the deletion: gives a deletion number; during the grace period its login and connections cannot be used, and once it ends the server deletes everything by itself | `saveslot server tenant delete --user <name>` |
| Withdraw a deletion in its grace period: everything is as before the start | `saveslot server tenant delete --cancel <deletion number>` |
| Check how a deletion is going, and its receipt once done | `saveslot server tenant delete --status <deletion number>` |
| List every deletion neither done nor withdrawn | `saveslot server tenant delete --list` |

The grace period is 7 days by default; change the default with `SAVESLOT_TENANT_DELETION_GRACE` (in seconds, at most 21 days), or give another for one deletion with `--grace <seconds>` when starting it. During the grace period the data cannot be exported: to export, withdraw, export, then start again. Once the deletion is done the account is gone too, and the account no longer finds the receipt: look it up by the deletion number (or the tenant ID), so keep it. Copies in your own backups are not deleted; they go when your backup retention period ends, so tell users how long that is. The instance's write-ahead log may also still hold the deleted data for a while: SaveSlot runs a checkpoint and switches to a new segment where the instance is set up for the clean-up in place (above; otherwise it does neither, and the receipt says what is missing), but the segments a replication slot still needs (a standby's, or one for change data capture), those `wal_keep_size` keeps, and those your WAL archive took are not cleaned by it; they go when the slot's consumer moves on, when they fall out of `wal_keep_size`, and when your archive's retention ends. Drop replication slots that are not used, and count the WAL archive with your backups when you tell users how long copies remain. With external login, name the account with `--subject <account ID>`.

**Changing the database server's address while a deletion is being carried out.** A deletion past its grace period drops only on the server it began on. When `SAVESLOT_CELL_DATABASE_URL` leads to another server by then, that one deletion waits, and `--status` and `--list` show it as `other_server`; everything else is served. Put the address back and it finishes. When the former server is gone for good, run `saveslot server tenant delete --tenant <tenant ID> --database-missing`: SaveSlot then looks on the server in use. With none of the tenant's databases there, the deletion ends, and the receipt says that you declared the former server gone. When they moved along (you restored a dump there, or upgraded with `pg_upgrade`, which gives the server a new identity), it recognizes them by the deletion recorded in them, drops them there, and the receipt says that. Databases of that name it does not recognize are left, and the deletion shows `databases_unrecognized`: look at them, drop them by hand if they are the tenant's, and it goes on by itself. When it shows `identity_unreadable`, SaveSlot's role may no longer run `pg_control_system()`: grant it `EXECUTE` on it again, in the cell's maintenance database and in the tenant's, and the deletion goes on by itself. SaveSlot cannot tell two servers apart in two cases. A physical copy (a standby you promoted, a restore to a point in time) counts as the server it was copied from. And when SaveSlot's role may not run `pg_control_system()`, a server is known by its address only, so another instance behind the same address counts as the same. In both, the former server and its backups may still hold the deleted tenant: drop it there yourself, or remove that server.

## 4. Connecting agents and the command line

A person logs in on their own computer with `saveslot login --profile <name> --server <public address>`, which registers this server as a profile; the commands after that are the same as in local mode, with `--profile <name>` added to point at this server (chapter 11, section 5, "Getting started in server mode"). An agent's host goes through remote MCP, at the address `<public address>/mcp`, and authorization goes through OAuth (chapter 11, section 2, "Connecting in server mode").

## 5. Backup and restore

- **What to back up together**: the control database, and all the tenant databases. The control database holds the deletion register, the connection state and the high-water marks: when an older tenant database is restored, the restore procedure must use them to put back the revocations and range changes made after the backup and to delete again what was deleted after the backup (chapter 11, section 6, "Why you must go through the restore procedure after a restore"). One case this version cannot do yet: when confirming, withdrawing or carrying out a deletion again on the restored database is a case this version refuses (for instance an item you settled after the backup is still open in it, and the deletion would touch it). Then `server restore` refuses to restore that tenant and changes nothing (exit code 5): put back a newer backup. That holds only while the restore has not begun. If an earlier run stopped partway, the message says that the restore has begun and is not finished; then do not change to another backup, which could carry out a deletion that can still be cancelled: run the command again on the same database, and report it if it is refused again. In every other case it confirms the deletion again (hidden from every read, as any confirmed deletion), withdraws it again, or, for a deletion the register has as carried out that the restored database has not carried out (the backup is older than its execution), carries it out on the spot, as the register says; the output of `server restore` lists the deletions it made up.
- **Restoring one tenant**: first stop the server; put back from the backup only this tenant's database, and **do not put back the control database**. The database must have the encoding and locale SaveSlot makes it with (UTF8, the builtin provider's `C.UTF-8`, collation and character type `C`): let `pg_restore --create` make it as the backup has it, or make it first and restore into it, with `CREATE DATABASE "<database>" TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8' LOCALE 'C' OWNER saveslot;` or `createdb -T template0 -E UTF8 --locale-provider=builtin --builtin-locale=C.UTF-8 --lc-collate=C --lc-ctype=C -O saveslot <database>`; otherwise the next command refuses it and says so. Then run `saveslot server restore --tenant <tenant>` (with local accounts you can write `--user <account name>` instead, without looking up the tenant ID first); then start the server. While the server is running this command does nothing. If a database was swapped without going through this command, by design SaveSlot notices when it opens it, refuses to serve, and prompts you to run this command. This version notices a log whose end is below the high-water mark, and a deletion register holding a deletion the log cannot have reached; the high-water mark is advanced when the tenant is closed, as soon as a connection is revoked or its range changes, and after a deletion is confirmed, cancelled or carried out; when it notices, the requests to this tenant are answered `internal`, and the answer does not mention this command.
- **A restore refused though the backup is good**: after a deletion is carried out, `server restore` checks that the backup, once the deletion is made again in it, holds none of the deleted content, by the places the deletion register lists. From 0.7.0 the register also records which events those places are in, so backups of a tenant restored several times, each going on its own way since, are told apart and restored. The entries of earlier versions get this when 0.7.0 first opens the tenant, where the tenant's log has the confirmation the entry was made from. An entry for which it does not is checked as before, and a good backup can still be refused; the message says which deletions and what to do. No new entries of that kind arise once 0.7.0 has opened the tenant. When the command writes `restore_positions_left_out`, the restore went through, but content stayed at places the register had listed for a deletion before and does not any more: please report it, with the deletion it names. The register grows by about 100 bytes, and the names of the blocks listed, for each event a deletion's places are in.
- **A dump holds the grants to the read role**: with a read role for restricted SQL (section 1), the dump of a user's database has the `GRANT`s to it. Restored on a server without that role, those statements fail, and `pg_restore --exit-on-error` stops there: make the role on that server before you restore.
- **Dumping and restoring a tenant database with the second layer**: its `saveslot_app` schema belongs to the application-layer role, and SaveSlot's own role cannot read it. A dump made as SaveSlot's role fails there (`permission denied for schema saveslot_app`); a dump that holds it, restored as SaveSlot's role, fails at the schema's first table, and `pg_restore` goes on by default, so the restored database has no Artifact tables. Dump and restore as a role that can read and write both SaveSlot's tables and that schema: the server's superuser, or a role that is a member of both SaveSlot's role and the application-layer role with their privileges inherited. On the server you restore to, make the application-layer role and grant SaveSlot's role its membership first (section 1), restore with `pg_restore --exit-on-error`, and check afterwards that `saveslot_app` has its tables. **Before you add the role to a deployment whose tenants have the first layer, change your backups this way**: each existing tenant is moved to the second layer at its next opening, and a backup routine that ran as SaveSlot's role stops working for it from then on.
- **The control database is lost too**: it can only be put back from backup together with the tenant databases; this is disaster recovery: the changes to the deletion register, the connection state (revocations and range changes), accounts and credentials since the backup are lost with it, and the restore procedure cannot make them up. So the control database should be backed up more often and stored more safely than the tenant databases. After putting it back and before starting any server process, go through every deletion of a whole tenant not carried out yet, with `saveslot server tenant delete --list`: one withdrawn since the backup is waiting to be carried out again, and where the tenant's database could not be reached at the withdrawal, the server cannot tell, and deletes the tenant when it falls due. For each one, confirm it is still wanted, or withdraw it first. What to check against is the output of the commands that started and withdrew them: each writes one line on standard error, `tenant_deletion_started` or `tenant_deletion_withdrawn`, with the deletion number and the tenant ID. Keep the output of these two commands (in a managed environment, run them as a job whose output the log system collects): when the control database cannot be read, it is the only source. Without it, take the safest way: withdraw every deletion waiting to be carried out, and start again those that the people who asked for them confirm.
- **Moving the PostgreSQL server that holds the tenants' databases by a physical copy** (a base backup, a standby you promote, a restore to a point in time): the copy has the same system identifier as the server it was made from, so SaveSlot cannot tell the two apart, and `other_server` (section 3) does not protect you here ([`02-architecture.md`](../spec/02-architecture.md) §9, "Where two servers cannot be told apart"). If the former server is still up and a SaveSlot process reaches it, because its configuration still has the old address or the name still leads there, that process serves the tenants from it, and what people write goes there and is missing from the copy. The deletion of a whole tenant, too, can drop the databases on the former server and be recorded as completed, while the copy in use still holds the tenant. So move in this order:
  1. Stop every SaveSlot server process, and run no `saveslot server` command until step 6.
  2. Find out whether the copy has everything, while the former server can still be asked: `SELECT pg_current_wal_lsn()` there, and on a standby `SELECT pg_last_wal_replay_lsn()`, which must have reached that value. A base backup has everything when it was taken after step 1; a restore to a point in time, only when that point is after step 1.
  3. Shut the former server down cleanly, or cut off all access to it; then promote the standby. Do not let the former server come back within reach of SaveSlot.
  4. Put the new address in the configuration of every process, jobs that run `saveslot server` commands included: `SAVESLOT_CELL_DATABASE_URL`, and `SAVESLOT_CONTROL_DATABASE_URL` when the control database was on that server too.
  5. From each machine that runs SaveSlot, check that the former server can no longer be connected to and that the configured addresses can.
  6. If the copy does not have everything, this is also a restore, and it comes before the start: `server restore` does nothing while a server runs, and SaveSlot may not notice by itself that a database is behind. Run `saveslot server restore` for each tenant now; when the control database is behind too, follow the item above on losing it.
  7. Start the servers.

  The former server and its backups still hold the tenants deleted after the move; removing them there is up to you.

## 6. Watching usage: call records

To know which tenant was used how many times today, by which client, and how many writes really took effect, turn on the call records: add `SAVESLOT_CALL_RECORDS=on` to the configuration (off by default). From then on, at the end of each call, the server writes one more line of JSON on the standard output, carrying `"record": "call"`; the existing line per request stays as it is, without that field, and the field tells the two kinds apart. SaveSlot sends it nowhere: your existing log collection (systemd's journal, a container's log driver) takes it. The fields are in [spec 02 §9 "Call records"](../spec/02-architecture.md).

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

## 9. Upgrading to 0.4.0

0.4.0 changes the control database's format, so do as section 2's "Upgrading to a version that changes the control database's format stops every process" says. It also takes the tenant databases' storage format from 5 to 6. What the deployer needs to know:

- **Take a snapshot of each tenant database before upgrading** (or use the database's own dump). After the upgrade 0.3 cannot open a database of format 6: going back to 0.3 is only by putting back the snapshot taken before, and everything written after the upgrade is lost with it.
- **The control database is upgraded once.** The control plane's format goes from 3 to 4, and the external login's from 2 to 3; `server start` (or `server init`) upgrades them before serving, as section 2 says. 0.3 refuses to start on the control database afterwards, so going back to 0.3 also means putting back the control database's snapshot.
- **Each tenant is upgraded the first time it is opened.** The first time the new version uses a tenant, it upgrades that tenant's database to format 6 under the tenant's lock; the service log records `upgrading`, `upgrade_step` and `upgraded` step by step, with the tenant's database name. The step reads the tenant's log twice and writes it once: the log's tables are written another way (checksums stored as bytes), and it checks event by event that nothing the log says changed. A large tenant takes a few minutes, and its requests wait meanwhile; clients' request timeouts have to cover that time, or they retry after a timeout.
- **0.4.0 stops everything to upgrade, so after the upgrade nothing takes twice the space.** The old log tables are dropped in the same step, and after the upgrade each tenant database holds only the copy in the new layout. During the upgrade there has to be room: leave room for each tenant database at the ratio of "Space" in spec 02 §8 (about three times the database again), since the old tables are still there until the new ones are written and committed.
- **When a tenant's upgrade fails**: the service log records `upgrade_failed` with the step that failed; when the check did not pass, also the kind of mismatch and its `seq`. The tenant stays at format 5, its data unaffected, and its requests get an internal error. The server does not run the step for that tenant again until a back-off has passed (a minute at first, doubling while it keeps failing, an hour at most); meanwhile its requests get the same error, and the log has one `upgrade_failed` line per back-off, with `backoff: true` and `next_at`, the time of the next try. A restart of the server tries again at once, and so does rebuilding or importing the tenant into a new database. With several server processes, each keeps its own back-off: when another process has upgraded the tenant meanwhile, this one still answers the tenant's requests with the error until its back-off has passed, up to an hour, so behind a load balancer some requests to that tenant fail and others succeed; restarting that process ends it. The drop of the old tables waits for their lock at most 5 seconds; when it cannot have it (another session has an old table open, say) that too is a failure, with SQLSTATE `55P03`, and the step runs again once the back-off has passed. A defect of the new version waits for the release that fixes it; too little disk is fixed by adding space, and the step then finishes by itself.
- **A full disk while writing the WAL**: the whole PostgreSQL instance restarts, and a tenant being upgraded may leave the new tables' data files in the server's data directory, which SaveSlot can neither recognize nor delete. Reclaiming them is up to you: rebuild the tenant from its log into a new database, or use the database's own dump and restore. So leave enough room before upgrading.
- **Restoring a tenant just after the upgrade**: the connection state is recorded from a tenant's log only when the new version first opens that tenant, and the server opens a tenant only when a request comes for it. A tenant restored after the upgrade and before it was opened does not get back the revocations and range changes made before the upgrade: let it be opened once before the backup is put back (the database still in place; opening the put-back copy records the backup's state), then restore it, or check with `saveslot connection list` after the restore, and revoke again or narrow again what should be.
- **Privacy deletion is carried out.** A confirmed deletion is erased at expiry, and its residue cleaned up in place; on PostgreSQL the clean-up needs the grants of section 1, "What privileges the database role needs". Without them the residue stays in the database's files, and the service log says so.

Specification: [`../spec/02-architecture.md`](../spec/02-architecture.md) §8 "Format versions, export, import and restore", "The upgrade mechanism".

## 10. Upgrading to 0.5.0

0.5.0 changes the control database's format, so do as section 2's "Upgrading to a version that changes the control database's format stops every process" says. It also takes the tenant databases' storage format from 6 to 7. What the deployer needs to know:

- **Take a snapshot of the control database and of each tenant database before upgrading** (or use the database's own dump); in server mode SaveSlot makes no backup of its own. After the upgrade 0.4 opens neither: going back to 0.4 is only by putting back those snapshots, and everything written after the upgrade is lost with them.
- **Stop every process first.** A 0.5.0 process started while a 0.4 one still runs refuses to start (exit code 5) and changes nothing.
- **The control database is upgraded once.** The control plane's format goes from 4 to 5 (the register of Artifact deletions), and remote authorization's from 4 to 5 (the confirmation page of an item only the user may confirm); `server start` (or `server init`) upgrades them before serving, as section 2 says. Both steps only add tables: no row is removed, and the command line's sign-ins and the connections already issued keep working. 0.4 then refuses to start on the control database (exit code 5), changing nothing.
- **Each tenant is upgraded the first time it is opened**, to format 7, under the tenant's lock, the service log recording the steps as in section 9. The step adds one column to the read records (where an Artifact's reads came from) and rewrites no table, so it takes milliseconds whatever the tenant's size, and needs no room beyond the usual.
- **Make the `saveslot_app` role, or give SaveSlot's role `CREATEROLE` so that it makes it, before 0.5.0 first opens a tenant.** Whether a tenant's Artifacts are kept apart by that role is decided when its `saveslot_app` schema is made, which is the first time 0.5.0 opens the tenant (section 1, "Artifacts are kept apart by a role of their own, when there is one"). A tenant first opened without the role has the first layer only until the role is there; then an opening moves it to the second, and the service log (`app_storage_layer`) says so.
- **An export is a way back to 0.4 only for a tenant that never issued a connection with `saveslot.artifact`, never had a linked table whose provider gives its fields aliases, and never set a slot's `user_session_only`.** Any one of the three takes the tenant's export to event format 3, which 0.4 refuses at import (`unsupported_format`): the connection itself, the linked table's definition (`schema.compiled` at `v` = 4), or the slot policy (`slot.policy_set` at `v` = 4). Clearing `user_session_only` later does not undo it, as the events already written stay in the log. While a deletion is in its grace period, export with `--include-pending-deletion` for 0.4 to import the file.

Specification: [`../spec/02-architecture.md`](../spec/02-architecture.md) §8 "Format versions, export, import and restore", "The upgrade mechanism".

## 11. Upgrading to 0.6.0

0.6.0 changes the control database's format from 5 to 6, so do as section 2's "Upgrading to a version that changes the control database's format stops every process" says. It also takes the tenant databases' storage format from 7 to 8. There is no way back in place: afterwards 0.5 opens neither, and going back is only by the snapshots taken before.

**Before you stop**

- **Check the connections**: each process now uses 9 connections the limit does not count, where 0.5 used 6 (section 2, "Make sure the database has enough connections").
- **Check who takes the snapshots**: where tenants have the second layer, dump as a role that can read `saveslot_app` too (section 5).
- Settings that are new and must be the same in every process: `SAVESLOT_TENANT_DELETION_GRACE`, `SAVESLOT_VIEWER_URL`, `SAVESLOT_WEB_HOME_URL`. All three may be left out.

**The upgrade, in this order**

1. Stop every process, and wait until each has exited. A 0.6.0 process started while a 0.5 one still runs refuses to start (exit code 5) and changes nothing.
2. With everything stopped, take a snapshot of the control database and of every tenant database (or use the database's own dump). They go back together, so they have to be of the same moment. In server mode SaveSlot makes no backup of its own.
3. Start one process of 0.6.0, or run `saveslot server init` first. It upgrades the control database before it serves.
4. When its `/ready` answers 200, start the others.

Each tenant is upgraded the first time it is opened, under the tenant's lock. The step reads the tenant's log once, only adds tables, a column and indexes, and rewrites nothing, so it is quick: a log of 200,000 events took about 2.5 seconds on a laptop, in local mode. The tenant's requests wait meanwhile. When a tenant's upgrade fails, it stays at format 7 with its data unaffected, and is tried again as section 9 describes.

**Checking that it worked**

- The service log has `control_upgraded` with `tables` `control`, `from` 5 and `to` 6, once. If you ran `server init` first, it is not in the log: `server init` said in the terminal that it upgraded the control plane tables from format 5 to 6.
- For each tenant opened since, it has `upgraded` with `from` 7 and `to` 8, and no `upgrade_failed`.
- To see it in the databases: `SELECT value FROM control_meta WHERE key = 'format'` in the control database gives 6, and `SELECT value FROM meta WHERE key = 'storage_format'` in a tenant's database gives 8. A tenant nobody has used since still says 7; that is not a fault.
- Sign in with one account, read something you know, and run `saveslot verify`. Sign-ins and connections from before keep working.

Keep the snapshots until you are sure you will not go back, then delete them: what users delete after the upgrade is still in them.

**Restoring a tenant from a backup made before the upgrade.** From 0.6.0 the deletion register records by their IDs which sentences a deletion is of; the entries of earlier versions get the IDs when 0.6.0 first opens the tenant. When an entry has none and the backup does not have the confirmation of its deletion, what `saveslot server restore` finds may be another sentence, so it does not erase it at once, even when the deletion had been carried out before: the content cannot be read any more, the deletion has 24 hours of grace again (or until its registered due time, when that is later). After such a restore, ask the tenant's user to look at their pending deletions:

- First see whether it is something they deleted themselves. If they are not sure, they should not cancel: it is erased when it is due.
- Cancel only when it is certainly not something they deleted.
- Cancelling cancels the whole deletion, also for what it was really of. If an earlier backup or another one is restored after that, something deleted before the upgrade can be back: look for it, and delete it again.

**Going back to 0.5.4**

1. Stop every process.
2. Dump the control database and the tenant databases as they are now. This is only for looking something up later, such as content a deletion takes (below); delete the dump when you no longer need it.
3. Put back the control database and every tenant database from the snapshots taken before the upgrade, all of them. A tenant database is made with the encoding and locale section 5 gives.
4. Start 0.5.4. As the control database and the tenant databases are of the same moment, `server restore` is not needed.

Everything written after the upgrade is lost, and with it what was decided since:

- **Content deleted since is back**, and has to be deleted again.
- **A deletion confirmed before the upgrade and cancelled after it is pending again.** 0.5.4 carries it out once it is due, which may be right after it starts, before anyone can cancel it again. The content is then only in the dump of step 2.
- **Connections revoked or narrowed since work as they did before**, with their old tokens: revoke or narrow them again.
- Connections made since are gone, and an app that signed in through OAuth and has renewed its token since has to be authorized again.

The database of an account made after the upgrade stays on the instance with no account to it: drop it yourself.

Putting back only some of the databases does not work: 0.5.4 refuses to start on a control database of format 6 (exit code 5), and refuses a tenant database of format 8 (`format_too_new`), changing nothing.

**An export is a way back for a single tenant only** when none of its tables or fields ever had a display name (`label`) and no whole slot was ever deleted in it, cancelled deletions included. Otherwise the export says event format 4, which 0.5 refuses at import (`unsupported_format`), changing nothing. A deletion by source data still in its grace period does not stand in the way: exported as usual, it is final once imported; exported with `--include-pending-deletion`, it can still be cancelled until it is due.

Specification: [`../spec/02-architecture.md`](../spec/02-architecture.md) §8 "Format versions, export, import and restore", "The upgrade mechanism".

## 12. Upgrading to 0.7.0

0.7.0 changes the formats of the control database, so do as section 2's "Upgrading to a version that changes the control database's format stops every process" says. It also takes the tenant databases' storage format from 8 to 9. There is no way back in place: afterwards 0.6 opens neither, and going back is only by the snapshots taken before. Coming from 0.5, read section 11 too: what it says to check and to look at afterwards holds as well.

**Before you stop**

- **Check the connections**: each process now uses 10 connections the limits do not count, where 0.6 used 9, and up to 10 more for reads (`SAVESLOT_TENANT_READ_CONNECTIONS`). With the defaults that is up to 70 a process, where it was 59, and 3 for each import at the same time (section 2, "Make sure the database has enough connections").
- **A front end of your own that uses console sessions has to be changed first.** Issuing a connection, widening its slot range, changing a slot's policy and exporting are now confirmed on a page of the service: the answer is 403 `reverification_required` with the address of that page, `confirm_url`. Issuing one soon after the person signed in can go without it (`SAVESLOT_RECENT_LOGIN_SECONDS`).
- **Optional: the role for restricted SQL**, `saveslot_sql` (section 1). Without it everything works as before.
- Settings that are new and must be the same in every process: `SAVESLOT_SQL_ROLE`, `SAVESLOT_RECENT_LOGIN_SECONDS`, `SAVESLOT_HOST_RETURN_URL`. All three may be left out.

**The upgrade, in this order**

1. Stop every process, and wait until each has exited.
2. With everything stopped, take a snapshot of the control database and of every tenant database (or use the database's own dump). They go back together, so they have to be of the same moment. In server mode SaveSlot makes no backup of its own.
3. Start one process of 0.7.0, or run `saveslot server init` first. It upgrades the control database before it serves.
4. When its `/ready` answers 200, start the others.

Each tenant is upgraded the first time it is opened, under the tenant's lock, and its requests wait meanwhile. The step adds a table, a column and an index, and drops a column and a table nothing reads any more; it rewrites no data table. When a tenant's upgrade fails, it stays at format 8 with its data unaffected, and is tried again as section 9 describes.

An app whose sign-in was under way when you stopped has to start it again. Sign-ins and connections from before keep working.

**Checking that it worked**

- The service log has `control_upgraded` once for each set of tables you use, by its `tables`: `control` from 6 to 7, `oauth` from 5 to 6, `accounts` from 1 to 2, `external` from 3 to 4. If you ran `server init` first, they are not in the log: `server init` said so in the terminal.
- For each tenant opened since, it has `upgraded` with `from` 8 and `to` 9, and no `upgrade_failed`.
- To see it in the databases: `SELECT value FROM control_meta WHERE key = 'format'` in the control database gives 7, and `SELECT value FROM meta WHERE key = 'storage_format'` in a tenant's database gives 9. A tenant nobody has used since still says 8; that is not a fault.
- Sign in with one account, read something you know, and run `saveslot verify`. It now also lists values an earlier version left different from what the log gives. If it lists any, `saveslot verify --repair` shows each as it is and as it should be, and puts them right once confirmed. Do this before you change the structure of a table it names.

Keep the snapshots until you are sure you will not go back, then delete them: what users delete after the upgrade is still in them.

**Going back to 0.6.2** is done as section 11 says for 0.5.4, with 0.6.2 in its place: stop every process, dump the databases as they are now, put back all of them from the snapshots, start 0.6.2. The same is lost, and has to be done again: everything written since, deletions made since, a deletion cancelled since, connections revoked or narrowed since. The shares of Artifacts and the names people gave themselves are gone too.

Putting back only some of the databases does not work: 0.6.2 refuses to start on a control database of format 7 (exit code 5), and refuses a tenant database of format 9 (`format_too_new`), changing nothing.

**Do not count on an export as a way back.** 0.6.2 refuses one that says event format 5 (`unsupported_format`), changing nothing, and an export says so once the log holds something only 0.7.0 writes, such as some deletions by source, some writes that only cite an earlier source, or values put right with `verify --repair`.

Specification: [`../spec/02-architecture.md`](../spec/02-architecture.md) §8 "Format versions, export, import and restore", "The upgrade mechanism".
