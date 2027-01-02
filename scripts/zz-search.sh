# A search on a check branch: never fails, so that no issue is opened; the results are in soak/.
mkdir -p soak
S=${SOAK_SHARD%%/*}
T=packages/store-pglite/src
B=$((${GITHUB_RUN_NUMBER:-1} * 100 + ${S:-1} * 10))
for i in 1 2 3 4; do # the recorded history first
  GEN=$([ $i -gt 3 ] && echo span || echo spoken) N=20000 MINUTES=45 SEED3=$((B + i)) OUT11=$PWD/soak/span-$i.txt pnpm exec vitest run --maxWorkers=1 $T/zz-lift11.prop.test.ts > soak/span-$i.out 2>&1 &
done
wait
for f in soak/span-*.txt; do echo "== $f"; sed -n '/^END/,$p' $f; done
for f in soak/span-*.out; do echo "== $f"; grep -o '@ROWS .*' $f | sed -E 's/"(e|r)_[A-Z0-9]+"/"ROW"/g' | sort | uniq -c | sort -rn | head -40; done
exit 0
