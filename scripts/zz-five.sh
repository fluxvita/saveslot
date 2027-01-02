#!/bin/sh
# One set of histories on two kernels: this branch and main.
set -e
SEED=$((81000 + ${SOAK_SHARD%%/*}))
ROOT=$(pwd)
mkdir -p soak
cp -a "$ROOT" ../k-main
# The copied files' times are not the index's.
(cd ../k-main && { git update-index -q --refresh || true; } && git apply --index scripts/zz-main.patch && pnpm exec vitest list --filesOnly packages/store-pglite/src/zz-five.test.ts)
run() { (cd "$2" && PROP_SEED=$SEED ZZ_MS=2460000 ZZ_OUT="$ROOT/soak/$1-$SEED.txt" pnpm exec vitest run packages/store-pglite/src/zz-five.test.ts --maxWorkers=1 > "$ROOT/soak/$1-$SEED.log" 2>&1) || echo "$1 failed" >> "$ROOT/soak/failed.txt"; }
run new "$ROOT" & run main ../k-main &
wait
tail -n 3 soak/*.log
test ! -f soak/failed.txt
