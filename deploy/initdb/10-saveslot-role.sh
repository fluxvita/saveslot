#!/bin/sh
# Run once by the postgres image on an empty data directory: the role saveslot runs as, no superuser
# (02-architecture §9 «Prerequisites for self-hosting»): owner of the control database, CREATEDB for the tenants'
# databases. Its password is the secret's.
#
# Then what the clean-up of plaintext residue needs beyond the tenants' databases, which saveslot owns
# (02-architecture §7 «Privileges residue cleanup needs on PostgreSQL»): the two grants, given once
# for the instance, the EXECUTE on
# pg_switch_wal() in the database postgres, which is the cell's maintenance database here
# (SAVESLOT_CELL_DATABASE_URL in compose.yaml) and where saveslot runs it; and the instance run with
# wal_recycle = off. This script runs as the image's superuser, so it sets that itself (kept in
# postgresql.auto.conf, read at every start). Without any of them only the tenant's own database
# is cleaned and the residue stays in the write-ahead log; `saveslot server start` logs
# residue_cleanup_unavailable naming what is missing.
#
# Last, the application-layer role (02-architecture §8 «Application-layer storage»): it owns each
# tenant's application-layer schema, and saveslot's role is its member without inheriting its
# privileges, so restricted SQL, run as saveslot, cannot reach that schema. Its name is the default
# of SAVESLOT_APP_ROLE.
set -eu
password=$(cat /run/secrets/saveslot-db-password)
psql -v ON_ERROR_STOP=1 -v pw="$password" --username "$POSTGRES_USER" --dbname postgres <<'SQL'
CREATE ROLE saveslot LOGIN CREATEDB PASSWORD :'pw';
CREATE DATABASE saveslot_control OWNER saveslot;
GRANT pg_checkpoint TO saveslot;
GRANT EXECUTE ON FUNCTION pg_switch_wal() TO saveslot;
ALTER SYSTEM SET wal_recycle = off;
CREATE ROLE saveslot_app NOLOGIN;
GRANT saveslot_app TO saveslot WITH INHERIT FALSE, SET TRUE;
SQL
