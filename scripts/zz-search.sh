# A search on a check branch: never fails, so that no issue is opened; the results are in soak/.
mkdir -p soak
S=${SOAK_SHARD%%/*}
T=packages/store-pglite/src
B=$((${GITHUB_RUN_NUMBER:-1} * 100 + ${S:-1} * 10))
for i in 1 2 3 4; do
  GEN=$([ $i -gt 3 ] && echo span || echo spoken) N=20000 MINUTES=15 SEED3=$((B + i)) OUT11=$PWD/soak/span-$i.txt pnpm exec vitest run --maxWorkers=1 $T/zz-lift11.prop.test.ts > soak/span-$i.out 2>&1 &
done
wait
for f in soak/span-*.txt; do echo "== $f"; sed -n '/^END/,$p' $f; done
exit 0
