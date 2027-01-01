# A search on a check branch: never fails, so that no issue is opened; the results are in soak/.
mkdir -p soak
S=${SOAK_SHARD%%/*}
T=packages/store-pglite/src
[ "${S:-1}" = 1 ] && OUT11=$PWD/soak/shapes.txt pnpm exec vitest run --maxWorkers=1 $T/zz-lr-e.test.ts > soak/shapes.out 2>&1
B=$((${GITHUB_RUN_NUMBER:-1} * 100 + ${S:-1} * 10))
for i in 1 2 3 4; do
  N=20000 MINUTES=35 SEED3=$((B + i)) OUT11=$PWD/soak/random-$i.txt pnpm exec vitest run --maxWorkers=1 $T/zz-lift11.prop.test.ts > soak/random-$i.out 2>&1 &
done
wait
for f in soak/shapes.txt soak/random-*.txt; do echo "== $f"; sed -n '/^END/,$p' $f; done
exit 0
