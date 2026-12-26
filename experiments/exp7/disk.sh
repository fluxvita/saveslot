#!/bin/sh
# A PostgreSQL server on a small disk of its own (a macOS disk image), experiment `small-disk.ts` on
# it, and both removed. For another system, mount a file system of 900 MB at $M instead.
#   PG_BIN=<PostgreSQL 18's bin> experiments/exp7/disk.sh <free MB> <small-disk.ts's options>
# Prints the least free space seen while the tables were rewritten.
set -u
FREE=$1; shift
D=$(mktemp -d /tmp/saveslot-small-XXXXXX); M=$D/m; mkdir "$M"
hdiutil create -quiet -size 900m -fs HFS+ -volname saveslot-small -type SPARSE "$D/d" || exit 2
hdiutil attach -quiet -nobrowse -mountpoint "$M" "$D/d.sparseimage" || exit 2
P=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
"$PG_BIN/initdb" -D "$M/pg" -U check --locale=C -E UTF8 > "$D/init.log"
"$PG_BIN/pg_ctl" -D "$M/pg" -l "$D/pg.log" -w \
  -o "-p $P -c listen_addresses=127.0.0.1 -c unix_socket_directories=$D -c max_wal_size=1GB -c min_wal_size=32MB" start > /dev/null
free() { df -k "$M" | tail -1 | awk '{print int($4/1024)}'; }
(
  until [ -s "$D/ready" ]; do sleep 0.1; done
  [ "$(free)" -gt "$FREE" ] && dd if=/dev/zero of="$M/ballast" bs=1048576 count=$(($(free) - FREE)) 2> /dev/null
  echo "free at the start: $(free) MB, the log: $(du -sm "$M/pg/pg_wal" | cut -f1) MB"
  while :; do free; sleep 0.05; done > "$D/free"
) &
W=$!
SAVESLOT_CHECK_URL="postgres://check@127.0.0.1:$P/postgres" \
  node --conditions=source "$(dirname "$0")/small-disk.ts" --ready "$D/ready" "$@"
RC=$?
kill $W; wait $W 2> /dev/null
echo "least free: $(sort -n "$D/free" | head -1) MB"
grep -m2 -E 'PANIC|No space' "$D/pg.log"
"$PG_BIN/pg_ctl" -D "$M/pg" -m immediate stop > /dev/null 2>&1
hdiutil detach -quiet -force "$M" && rm -rf "$D"
exit $RC
