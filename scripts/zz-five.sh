#!/bin/sh
# One set of histories on three kernels: this branch, its head before the review, and main.
set -e
SEED=$((81000 + ${SOAK_SHARD%%/*}))
ROOT=$(pwd)
mkdir -p soak
for v in old main; do cp -a "$ROOT" "../k-$v"; (cd "../k-$v" && git apply scripts/zz-$v.patch); done
run() { (cd "$2" && PROP_SEED=$SEED ZZ_MS=2460000 ZZ_OUT="$ROOT/soak/$1-$SEED.txt" pnpm exec vitest run --maxWorkers=1 packages/store-pglite/src/zz-five.test.ts > "$ROOT/soak/$1-$SEED.log" 2>&1) || echo "$1 failed" >> "$ROOT/soak/failed.txt"; }
run new "$ROOT" & run old ../k-old & run main ../k-main &
wait
tail -n 3 soak/*.log
test ! -f soak/failed.txt
